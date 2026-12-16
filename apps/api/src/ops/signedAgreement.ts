/**
 * The signed copy of a worker agreement: the exact text issued (renderedBody,
 * never edited) followed by the signing record, which holds the name typed,
 * time, home address, 48-hour opt-out, KID acknowledgement, IP, browser,
 * template version and text fingerprint.
 *
 * At signing it is written once to S3 at contracts/{userId}/{documentId}.html
 * and emailed to the worker and the office. The S3 write is conditional
 * (If-None-Match: *), so an object already there is never replaced, and a
 * document that already has a signedCopyKey is never uploaded again. Neither
 * step can undo a signature: the database row is the record, and the copy
 * can always be rebuilt from it (the admin download does so when S3 has none).
 */

import type { WorkerDocument } from '@prisma/client';
import { prisma } from '../prisma';
import { env } from '../env';
import { uploadOnce } from '../services/s3';
import { sendSignedAgreementCopies } from '../services/email/agreements';
import { companyValues } from './documents';
import { esc, textToHtml } from '../routes/ops/print';
import { workerRef } from './service';

const londonTime = (d: Date) => d.toLocaleString('en-GB', {
  timeZone: 'Europe/London', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short',
});
const londonDay = (d: Date) => d.toLocaleDateString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'long', year: 'numeric' });

export interface SigningContext {
  workerName: string;
  workerEmail: string;
  workerRef: string | null;
  templateTitle: string;
  kid: { version: number; acknowledgedAt: Date | null } | null;
}

export async function signingContext(doc: Pick<WorkerDocument, 'userId' | 'templateId' | 'acceptedAt'>): Promise<SigningContext> {
  const [user, template, kid] = await Promise.all([
    prisma.user.findUnique({ where: { id: doc.userId }, select: { firstName: true, lastName: true, email: true, workerProfile: { select: { workerNo: true } } } }),
    prisma.documentTemplate.findUnique({ where: { id: doc.templateId }, select: { title: true } }),
    // The KID in force when they signed: the latest one issued before then.
    prisma.workerDocument.findFirst({
      where: { userId: doc.userId, type: 'KEY_INFORMATION_DOCUMENT', issuedAt: { lte: doc.acceptedAt ?? new Date() } },
      orderBy: { issuedAt: 'desc' }, select: { version: true, acknowledgedAt: true },
    }),
  ]);
  return {
    workerName: `${user?.firstName ?? ''} ${user?.lastName ?? ''}`.trim(),
    workerEmail: user?.email ?? '',
    workerRef: workerRef(user?.workerProfile?.workerNo),
    templateTitle: template?.title ?? 'Worker agreement',
    kid,
  };
}

/** The signing record as label/value pairs, in the order shown. Empty until signed. */
export function signingRecord(doc: WorkerDocument, ctx: SigningContext): Array<[string, string]> {
  if (doc.status !== 'ACCEPTED' && doc.status !== 'SUPERSEDED') return [];
  if (!doc.acceptedAt) return [];
  const rows: Array<[string, string]> = [
    ['Signed electronically by', `${doc.acceptedName ?? ''} (name typed)`],
    ['Worker on record', `${ctx.workerName}${ctx.workerRef ? `, worker ID ${ctx.workerRef}` : ''}`],
    ['Home address given', doc.signerAddress || 'Not given'],
    ['Signed at', `${londonTime(doc.acceptedAt)} (${doc.acceptedAt.toISOString()})`],
    ['Start date of this Agreement', londonDay(doc.acceptedAt)],
    ['Statement confirmed', doc.acceptanceStatement ?? ''],
    ['48-hour opt-out (Schedule 2)', doc.workingTimeOptOut == null ? 'Not recorded' : doc.workingTimeOptOut ? 'Yes: opted out of the 48-hour average week' : 'No'],
    ['Key Information Document', ctx.kid ? `Version ${ctx.kid.version}${ctx.kid.acknowledgedAt ? `, receipt confirmed ${londonTime(ctx.kid.acknowledgedAt)}` : ''}` : 'Not found'],
    ['How it was signed', doc.acceptanceMethod ?? ''],
  ];
  if (doc.acceptanceRecordedBy) rows.push(['Recorded by', doc.acceptanceRecordedBy]);
  rows.push(
    ['IP address', doc.acceptanceIp ?? 'Not recorded'],
    ['Browser', doc.acceptanceUserAgent ?? 'Not recorded'],
    ['Template', `${ctx.templateTitle}, version ${doc.version}`],
    ['Agreement reference', doc.id],
    ['Text fingerprint (SHA-256)', doc.bodySha256 ?? ''],
  );
  return rows;
}

/** The signing record as HTML, for the end of the agreement wherever it is shown. */
export function signingRecordHtml(doc: WorkerDocument, ctx: SigningContext): string {
  const rows = signingRecord(doc, ctx);
  if (!rows.length) return '';
  return `<section class="signing-record"><h2>Signing record</h2>
<table style="table-layout:fixed;width:100%">${rows.map(([k, v]) => `<tr><th scope="row" style="width:34%">${esc(k)}</th><td style="overflow-wrap:anywhere;word-break:break-word">${esc(v)}</td></tr>`).join('')}</table>
<p class="note">This agreement was signed electronically by typing a full name, which is not a qualified electronic signature. The text above is exactly as issued; its SHA-256 fingerprint is shown above.</p></section>`;
}

/** The whole signed copy: a standalone page with no scripts, as archived and emailed. */
export function signedAgreementHtml(doc: WorkerDocument, ctx: SigningContext): string {
  const company = companyValues();
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>${esc(`${ctx.templateTitle}: ${ctx.workerName}`)}</title>
<style>
  body { font: 11pt/1.55 Arial, Helvetica, sans-serif; color: #1a1a1a; max-width: 820px; margin: 0 auto; padding: 32px 28px; }
  h1 { font-size: 21pt; margin: .2em 0 .4em; } h2 { font-size: 12pt; margin: 26px 0 10px; }
  p { margin: 0 0 10px; } ul { margin: 0 0 10px 20px; padding: 0; }
  .brand { font-size: 10pt; font-weight: 700; color: #b8962e; letter-spacing: .18em; }
  .signing-record { margin-top: 32px; padding-top: 12px; border-top: 2px solid #b8962e; }
  table { border-collapse: collapse; width: 100%; font-size: 10pt; margin: 10px 0 16px; }
  th, td { border: 1px solid #bfbfbf; padding: 7px 10px; text-align: left; vertical-align: top; word-break: break-word; }
  th { background: #efe7d2; width: 34%; }
  .note, footer { font-size: 9pt; color: #555; }
  @media print { body { padding: 0; max-width: none; } }
</style></head><body>
<div class="brand">VERGO</div>
${textToHtml(doc.renderedBody)}
${signingRecordHtml(doc, ctx)}
<footer>${esc(company['company.legalName'])} trading as ${esc(company['company.tradingName'])}, company number ${esc(company['company.number'])}. Questions: ${esc(company['company.email'])}.</footer>
</body></html>`;
}

export const signedCopyKey = (doc: Pick<WorkerDocument, 'userId' | 'id'>) => `contracts/${doc.userId}/${doc.id}.html`;

export const signedCopyFileName = (ctx: SigningContext, version: number) =>
  `VERGO-Casual-Worker-Agreement-v${version}-${ctx.workerName.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'worker'}.html`;

/**
 * Write the signed copy to S3 (once) and email it to the worker and the
 * office. Never throws: a failure is logged and the signature stands.
 */
export async function afterSigning(documentId: string): Promise<{ archived: boolean; emailed: boolean }> {
  const out = { archived: false, emailed: false };
  try {
    const doc = await prisma.workerDocument.findUnique({ where: { id: documentId } });
    if (!doc || doc.type !== 'ZERO_HOURS_AGREEMENT' || doc.status !== 'ACCEPTED') return out;
    const ctx = await signingContext(doc);
    const html = signedAgreementHtml(doc, ctx);

    if (doc.signedCopyKey) out.archived = true;
    else if (env.s3Configured) {
      const key = signedCopyKey(doc);
      try {
        await uploadOnce(key, Buffer.from(html, 'utf8'), 'text/html; charset=utf-8');
        out.archived = true;
      } catch (error: any) {
        // Already there (412): it was written by an earlier attempt and is kept as it is.
        if (error?.$metadata?.httpStatusCode === 412 || error?.name === 'PreconditionFailed') out.archived = true;
        else console.error('[AGREEMENT] signed copy not archived for', doc.id, error?.message ?? error);
      }
      if (out.archived) {
        await prisma.workerDocument.updateMany({ where: { id: doc.id, signedCopyKey: null }, data: { signedCopyKey: key } });
      }
    } else {
      console.warn('[AGREEMENT] S3 is not configured; the signed copy of', doc.id, 'is kept in the database only');
    }

    const sent = await sendSignedAgreementCopies({
      workerEmail: ctx.workerEmail, workerName: ctx.workerName, userId: doc.userId,
      version: doc.version, signedAt: doc.acceptedAt!, optOut: doc.workingTimeOptOut === true,
      attachment: { filename: signedCopyFileName(ctx, doc.version), content: Buffer.from(html, 'utf8') },
    });
    out.emailed = sent.worker && sent.office;
    if (!sent.worker || !sent.office) console.warn('[AGREEMENT] signed copy email not sent to', !sent.worker ? 'the worker' : 'the office', 'for', doc.id);
  } catch (error: any) {
    console.error('[AGREEMENT] after-signing step failed for', documentId, error?.message ?? error);
  }
  return out;
}
