/**
 * Documents the office asks a worker for (Staff profile > Request documents),
 * and what the worker sends back through their secure document link.
 *
 *   REQUESTED  asked, nothing back yet
 *   SUBMITTED  they sent something; the office looks at it
 *   RECEIVED   the office has what it needs
 *   CANCELLED  no longer needed
 *
 * Asking again for something still open re-sends it rather than making a
 * second item. Files go to S3 under staff-docs/ and are only ever handed to an
 * admin as a short-lived signed link. Receiving a right-to-work item is not the
 * right-to-work check: that is still recorded in Ops.
 */

import { randomUUID } from 'crypto';
import type { DocumentRequest, DocumentRequestFile } from '@prisma/client';
import { prisma } from '../prisma';
import { env } from '../env';
import { writeAudit } from './audit';
import { uploadBuffer } from '../services/s3';

export const RTW_LABEL = 'Proof of your right to work in the UK';
export const CONTRACT_LABEL = 'Read and sign your Key Information Document and employment agreement';
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_FILES_PER_REQUEST = 10;
const OPEN = ['REQUESTED', 'SUBMITTED'] as const;

class RequestError extends Error {
  constructor(public statusCode: number, message: string) { super(message); }
}
const fail = (statusCode: number, message: string): never => { throw new RequestError(statusCode, message); };

export type RequestWithFiles = DocumentRequest & { files: DocumentRequestFile[] };

/** Opens (or re-sends) right to work and/or a typed ask. Returns the items now open from this call. */
export async function openRequests(userId: string, ask: { rightToWork?: boolean; other?: string | null }, actor: string) {
  const touched: DocumentRequest[] = [];
  const upsert = async (kind: 'RIGHT_TO_WORK' | 'OTHER', label: string) => {
    const existing = await prisma.documentRequest.findFirst({
      where: { userId, kind, status: { in: [...OPEN] }, ...(kind === 'OTHER' ? { label } : {}) },
    });
    const row = existing
      ? await prisma.documentRequest.update({ where: { id: existing.id }, data: { lastSentAt: new Date(), sendCount: { increment: 1 } } })
      : await prisma.documentRequest.create({ data: { userId, kind, label, requestedBy: actor } });
    touched.push(row);
  };
  if (ask.rightToWork) await upsert('RIGHT_TO_WORK', RTW_LABEL);
  if (ask.other) await upsert('OTHER', ask.other);
  return touched;
}

/** Everything still open for a worker, oldest first. */
export function openFor(userId: string) {
  return prisma.documentRequest.findMany({
    where: { userId, status: { in: [...OPEN] } },
    orderBy: { createdAt: 'asc' },
    include: { files: { orderBy: { createdAt: 'asc' } } },
  });
}

/** Marks items as sent again (a reminder). */
export async function markResent(ids: string[]) {
  if (!ids.length) return;
  await prisma.documentRequest.updateMany({ where: { id: { in: ids } }, data: { lastSentAt: new Date(), sendCount: { increment: 1 } } });
}

/** The worker's own open item, or a 404 that looks the same as one that does not exist. */
async function ownOpen(userId: string, requestId: string) {
  const row = await prisma.documentRequest.findFirst({ where: { id: requestId, userId }, include: { files: true } });
  if (!row) fail(404, 'We could not find that request. It may have been withdrawn.');
  if (row!.status === 'CANCELLED') fail(409, 'We no longer need this one. Nothing to send.');
  if (row!.status === 'RECEIVED') fail(409, 'We already have this one, thank you. Nothing more to send.');
  return row!;
}

/** What the bytes really are; the browser's word for it is not trusted. */
export function sniffType(buf: Buffer): { contentType: string; ext: string } | null {
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return { contentType: 'application/pdf', ext: 'pdf' };
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { contentType: 'image/jpeg', ext: 'jpg' };
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { contentType: 'image/png', ext: 'png' };
  if (buf.length >= 12 && buf.subarray(4, 8).toString('latin1') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('latin1');
    if (['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand)) return { contentType: 'image/heic', ext: 'heic' };
  }
  return null;
}

const cleanName = (name: string) => name.replace(/[\\/\u0000-\u001f]/g, '').trim().slice(0, 200) || 'document';

/** Stores one file the worker sent for an open item. */
export async function addFile(userId: string, requestId: string, file: { fileName: string; dataBase64: string }, actor: string) {
  const row = await ownOpen(userId, requestId);
  if (row.files.length >= MAX_FILES_PER_REQUEST) fail(400, `That is the most files we can take for one item (${MAX_FILES_PER_REQUEST}). Reply to our email if you need to send more.`);
  const raw = file.dataBase64.includes(',') ? file.dataBase64.slice(file.dataBase64.indexOf(',') + 1) : file.dataBase64;
  const buf = Buffer.from(raw, 'base64');
  if (!buf.length) fail(400, 'That file was empty. Try choosing it again.');
  if (buf.length > MAX_FILE_BYTES) fail(400, 'That file is over 10MB. Try a photo instead, or a smaller PDF.');
  const type = sniffType(buf);
  if (!type) fail(400, 'Please send a photo (JPEG, PNG or HEIC) or a PDF.');
  if (!env.s3Configured) fail(503, 'Uploads are not available right now. Please reply to our email with the file attached instead.');
  const key = `staff-docs/${userId}/${requestId}/${randomUUID()}.${type!.ext}`;
  await uploadBuffer(key, buf, type!.contentType);
  const stored = await prisma.documentRequestFile.create({
    data: { requestId, key, fileName: cleanName(file.fileName), contentType: type!.contentType, size: buf.length },
  });
  await prisma.documentRequest.update({ where: { id: requestId }, data: { status: 'SUBMITTED', submittedAt: new Date() } });
  await writeAudit(actor, {
    action: 'DOCUMENT_REQUEST_FILE_ADDED', entityType: 'Worker', entityId: userId,
    newValue: { requestId, fileId: stored.id, contentType: stored.contentType, size: stored.size },
  });
  return { id: stored.id, fileName: stored.fileName, size: stored.size };
}

/** Takes a pasted share code apart from the spaces and dashes people type into it. */
export const normaliseShareCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * The worker says they have sent everything for an item: their note, and for
 * right to work a share code with date of birth (or the files they uploaded).
 */
export async function submit(userId: string, requestId: string, body: { note?: string | null; shareCode?: string | null; dateOfBirth?: string | null }, actor: string) {
  const row = await ownOpen(userId, requestId);
  const parts: string[] = [];
  if (row.kind === 'RIGHT_TO_WORK' && body.shareCode) {
    const code = normaliseShareCode(body.shareCode);
    if (code.length !== 9) fail(400, 'A share code is 9 letters and numbers, like W12 345 67X.');
    if (!body.dateOfBirth) fail(400, 'Add your date of birth with your share code. We need both to check it.');
    const dob = new Date(`${body.dateOfBirth}T12:00:00Z`);
    if (Number.isNaN(dob.getTime()) || dob > new Date()) fail(400, 'Check your date of birth.');
    parts.push(`Share code: ${code.slice(0, 3)} ${code.slice(3, 6)} ${code.slice(6)}`, `Date of birth: ${dob.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}`);
  }
  if (body.note) parts.push(body.note);
  if (!row.files.length && !parts.length) {
    fail(400, row.kind === 'RIGHT_TO_WORK' ? 'Add a photo or PDF, or your share code and date of birth.' : 'Add a photo or PDF first, or a note.');
  }
  const responseNote = parts.length ? parts.join('\n').slice(0, 1000) : row.responseNote;
  const updated = await prisma.documentRequest.update({
    where: { id: requestId },
    data: { status: 'SUBMITTED', submittedAt: new Date(), responseNote },
    include: { files: true },
  });
  await writeAudit(actor, {
    action: 'DOCUMENT_REQUEST_SUBMITTED', entityType: 'Worker', entityId: userId,
    newValue: { requestId, kind: row.kind, files: updated.files.length, withShareCode: Boolean(body.shareCode) },
  });
  return updated;
}

/** The office closes an item: it has what it needs, or no longer needs it. */
export async function close(requestId: string, outcome: 'RECEIVED' | 'CANCELLED', actor: string) {
  const row = await prisma.documentRequest.findUnique({ where: { id: requestId } });
  if (!row) fail(404, 'Request not found');
  if (!OPEN.includes(row!.status as (typeof OPEN)[number])) fail(409, 'That request is already closed.');
  const updated = await prisma.documentRequest.update({
    where: { id: requestId },
    data: { status: outcome, closedAt: new Date(), closedBy: actor },
  });
  await writeAudit(actor, {
    action: outcome === 'RECEIVED' ? 'DOCUMENT_REQUEST_RECEIVED' : 'DOCUMENT_REQUEST_CANCELLED',
    entityType: 'Worker', entityId: row!.userId, oldValue: { status: row!.status }, newValue: { requestId, status: outcome },
  });
  return updated;
}

export { RequestError };
