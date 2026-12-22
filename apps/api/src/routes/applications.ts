import { Router } from 'express';
import { z } from 'zod';
import { presignUpload, presignDownload, getS3Client, requireS3Config, uploadBuffer } from '../services/s3';
import { prisma } from '../prisma';
import { randomUUID } from 'crypto';
import { adminAuth } from '../middleware/adminAuth';
import { GetObjectCommand, DeleteObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { Readable } from 'stream';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcrypt';
import crypto from 'crypto';
import { env } from '../env';
import { sendApplicationNotificationEmail, sendApplicationConfirmationToApplicant, sendRosterApprovalEmail, sendApplicantMessageEmail } from '../services/email';
import { issueSetPasswordLink } from '../services/staffLogin';
import { staffPhotoUrls } from '../services/staffPhoto';
import { summariseChecks } from '../services/rightToWork';
import { authLogger } from '../services/logger';
import { groupRoleCounts, roleGroupLabel, roleNamesForLabel } from '../services/roleGroups';
import { ensureWorkerProfile } from '../ops/service';
import fs from 'node:fs/promises';
import path from 'node:path';
import { LOCAL_CV_PREFIX, MAX_CV_BYTES, isLocalCvKey, resolveLocalCvPath } from '../services/cvStorage';
import { queueCvAssessment, CV_ASSESSMENT_LIST_SELECT, NOT_IN_SCREENING, shapeCvAssessmentSummary, shapeCvAssessmentDetail } from '../services/cvAssessment';

const r = Router();

// ============================================
// HELPER FUNCTION FOR FILE VALIDATION
// ============================================
async function streamToBuffer(stream: Readable, maxBytes: number): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  
  for await (const chunk of stream) {
    totalBytes += chunk.length;
    if (totalBytes > maxBytes) {
      throw new Error('File exceeds maximum size');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

let fileTypeFromBufferFn: ((buffer: Buffer) => Promise<{ mime: string } | undefined>) | null = null;
const importEsmModule = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<any>;
const ALLOWED_CV_EXTENSIONS = new Set(['pdf', 'doc', 'docx']);
const ALLOWED_CV_MIME_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
]);
const DOC_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const ZIP_MAGIC_HEADERS = [
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.from([0x50, 0x4b, 0x05, 0x06]),
  Buffer.from([0x50, 0x4b, 0x07, 0x08]),
];

function localCvUploadsEnabled() {
  return env.allowLocalCvUploads && !env.s3Configured;
}

async function getFileType(buffer: Buffer) {
  if (!fileTypeFromBufferFn) {
    // `file-type` is ESM-only in current versions; use a real runtime import from CommonJS output.
    const mod = await importEsmModule('file-type');
    const modAny = mod as {
      fileTypeFromBuffer?: (buffer: Buffer) => Promise<{ mime: string } | undefined>;
      fromBuffer?: (buffer: Buffer) => Promise<{ mime: string } | undefined>;
    };
    fileTypeFromBufferFn = modAny.fileTypeFromBuffer ?? modAny.fromBuffer ?? null;
    if (!fileTypeFromBufferFn) {
      throw new Error('file-type: missing buffer detection function');
    }
  }
  const fn = fileTypeFromBufferFn;
  if (!fn) {
    throw new Error('file-type: buffer detection not initialized');
  }
  return fn(buffer);
}

function getCvExtension(fileNameOrKey: string) {
  const cleanValue = String(fileNameOrKey || '').split('?')[0];
  return cleanValue.split('.').pop()?.toLowerCase() || '';
}

function buildCvKey(applicantId: string, ext: string, storageMode: 's3' | 'local') {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');

  if (storageMode === 'local') {
    return `${LOCAL_CV_PREFIX}${now.getFullYear()}/${month}/${applicantId}/${randomUUID()}.${ext}`;
  }

  return `cv/${now.getFullYear()}/${now.getMonth() + 1}/${applicantId}/${randomUUID()}.${ext}`;
}

function getMimeTypeFromExtension(ext: string) {
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'doc') return 'application/msword';
  if (ext === 'docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  return 'application/octet-stream';
}

function bufferStartsWith(buffer: Buffer, prefix: Buffer) {
  return buffer.length >= prefix.length && buffer.subarray(0, prefix.length).equals(prefix);
}

function looksLikePdf(buffer: Buffer) {
  return buffer.length >= 5 && buffer.subarray(0, 5).toString('latin1') === '%PDF-';
}

function looksLikeDoc(buffer: Buffer) {
  return bufferStartsWith(buffer, DOC_MAGIC);
}

function looksLikeDocx(buffer: Buffer) {
  if (!ZIP_MAGIC_HEADERS.some((header) => bufferStartsWith(buffer, header))) {
    return false;
  }

  const sampleText = buffer.toString('latin1');
  return sampleText.includes('[Content_Types].xml') && sampleText.includes('word/');
}

function sampleMatchesCvExtension(ext: string, sampleBuffer: Buffer) {
  if (ext === 'pdf') return looksLikePdf(sampleBuffer);
  if (ext === 'doc') return looksLikeDoc(sampleBuffer);
  if (ext === 'docx') return looksLikeDocx(sampleBuffer);
  return false;
}

function mimeMatchesCvExtension(ext: string, mimeType: string) {
  const normalized = mimeType.toLowerCase();
  if (ext === 'pdf') return normalized === 'application/pdf';
  if (ext === 'doc') return normalized === 'application/msword';
  if (ext === 'docx') return normalized === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  return false;
}

function isAllowedCvFile(input: {
  fileName: string;
  declaredMimeType?: string | null;
  detectedMimeType?: string | null;
  sampleBuffer?: Buffer | null;
}) {
  const ext = getCvExtension(input.fileName);
  if (!ALLOWED_CV_EXTENSIONS.has(ext)) {
    return false;
  }

  if (input.sampleBuffer && sampleMatchesCvExtension(ext, input.sampleBuffer)) {
    return true;
  }

  if (input.detectedMimeType && ALLOWED_CV_MIME_TYPES.has(input.detectedMimeType)) {
    return mimeMatchesCvExtension(ext, input.detectedMimeType);
  }

  if (input.declaredMimeType && input.declaredMimeType !== 'application/octet-stream') {
    return mimeMatchesCvExtension(ext, input.declaredMimeType);
  }

  return false;
}

function decodeBase64Payload(value: string) {
  const content = value.includes(',') ? value.slice(value.indexOf(',') + 1) : value;
  return Buffer.from(content, 'base64');
}

function buildLocalCvUrl(appId: string) {
  return `/api/v1/applications/${encodeURIComponent(appId)}/cv/file`;
}

function sanitiseDownloadFileName(value: string) {
  return value.replace(/["\r\n]/g, '_');
}

function setNoStoreHeaders(res: import('express').Response) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
}

async function deleteStoredCv(key: string) {
  if (isLocalCvKey(key)) {
    const filePath = resolveLocalCvPath(key);
    try {
      await fs.unlink(filePath);
    } catch (error: any) {
      if (error?.code !== 'ENOENT') {
        throw error;
      }
    }
    return;
  }

  if (!key.startsWith('cv/') || !env.s3Configured) {
    return;
  }

  const s3 = getS3Client();
  await s3.send(new DeleteObjectCommand({
    Bucket: env.s3Bucket,
    Key: key
  }));
}

const stripHtml = (value: string) => value.replace(/<[^>]*>/g, '');

const optionalString = (max: number) =>
  z.preprocess(
    (value) => {
      if (typeof value !== 'string') return value;
      const trimmed = value.trim();
      return trimmed === '' ? undefined : trimmed;
    },
    z.string().max(max).optional()
  );

const optionalSanitizedString = (max: number) =>
  z.preprocess(
    (value) => {
      if (typeof value !== 'string') return value;
      const sanitized = stripHtml(value).trim();
      return sanitized === '' ? undefined : sanitized;
    },
    z.string().max(max).optional()
  );

const requiredString = (max: number) =>
  z.preprocess(
    (value) => (typeof value === 'string' ? value.trim() : value),
    z.string().min(1).max(max)
  );

const preferredJobTypeValues = [
  'Corporate Events',
  'Film & TV',
  'Music & Festivals',
  'Private Events',
  'Hospitality/Venues',
  'Weddings'
] as const;

const preferredJobTypeSchema = z.enum(preferredJobTypeValues);

function splitCommaSeparated(value: string | null | undefined) {
  if (!value) return [];
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

// ============================================
// CLEANUP JOB - Delete expired verifications every 6 hours. Expiry is checked
// on use, so this only tidies up, and each run wakes the database: keep it rare.
// ============================================
const cleanupInterval = setInterval(async () => {
  try {
    const now = new Date();
    const expiredVerifications = await prisma.fileUploadVerification.findMany({
      where: {
        expiresAt: {
          lt: now
        }
      },
      select: { key: true }
    });

    if (!expiredVerifications.length) {
      return;
    }

    const result = await prisma.fileUploadVerification.deleteMany({
      where: {
        key: {
          in: expiredVerifications.map((verification) => verification.key)
        }
      }
    });

    const deletions = await Promise.allSettled(
      expiredVerifications.map(({ key }) => deleteStoredCv(key))
    );
    const failedDeletes = deletions.filter((resultItem) => resultItem.status === 'rejected').length;

    if (result.count > 0) {
      console.log(`[CLEANUP] Deleted ${result.count} expired verification(s) and attempted ${expiredVerifications.length} blob cleanup(s)`);
    }
    if (failedDeletes > 0) {
      console.warn(`[CLEANUP] Failed to delete ${failedDeletes} expired upload blob(s)`);
    }
  } catch (error) {
    console.error('[CLEANUP] Failed to delete expired verifications:', error);
  }
}, 6 * 60 * 60 * 1000);
// Allow the process to exit naturally (important for tests/one-off scripts).
cleanupInterval.unref?.();

// ============================================
// RATE LIMITERS
// ============================================
const presignLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 5, // 5 uploads per minute per IP
  message: { error: 'Too many upload requests. Please try again in a minute.' }
});

const verifyLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10, // 10 verifications per minute per IP
  message: { error: 'Too many verification requests. Please try again in a minute.' }
});

const directUploadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 3,
  message: { error: 'Too many direct upload requests. Please try again in a minute.' }
});

// ============================================
// PRESIGN FOR CV UPLOAD
// ============================================
const presignBody = z.object({
  fileName: z.string().min(3).max(255),
  fileType: z.string().min(3).max(100)
});

r.post('/presign', presignLimiter, async (req, res, next) => {
  try {
    const { fileName, fileType } = presignBody.parse(req.body);
    const ext = getCvExtension(fileName);

    // extension whitelist
    if (!ALLOWED_CV_EXTENSIONS.has(ext)) {
      return res.status(400).json({ error: 'Only PDF/DOC/DOCX allowed' });
    }

    if (!env.s3Configured && localCvUploadsEnabled()) {
      return res.status(503).json({
        error: 'Presigned uploads are unavailable in this environment.',
        code: 'DIRECT_UPLOAD_REQUIRED'
      });
    }

    if (!env.s3Configured) {
      return res.status(503).json({
        error: 'CV uploads are unavailable in this environment. Please try again later.'
      });
    }

    const applicantId = randomUUID();
    const key = buildCvKey(applicantId, ext, 's3');
    const { url } = await presignUpload(key, fileType);

    // ✅ Store in database instead of Map
    await prisma.fileUploadVerification.create({
      data: {
        key,
        applicantId,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000) // 10 minutes
      }
    });

    const payload = { url, key, applicantId };
    res.json({ ok: true, ...payload, data: payload });
  } catch (e) { next(e); }
});

const directUploadBody = z.object({
  fileName: z.string().min(3).max(255),
  fileType: z.string().max(100).optional(),
  contentBase64: z.string().min(1)
});

r.post('/direct-upload', directUploadLimiter, async (req, res, next) => {
  try {
    const storageMode = env.s3Configured ? 's3' : (localCvUploadsEnabled() ? 'local' : null);
    if (!storageMode) {
      return res.status(503).json({
        error: 'Direct upload is disabled in this environment.'
      });
    }

    const { fileName, fileType, contentBase64 } = directUploadBody.parse(req.body);
    const ext = getCvExtension(fileName);
    if (!ALLOWED_CV_EXTENSIONS.has(ext)) {
      return res.status(400).json({ error: 'Only PDF/DOC/DOCX allowed' });
    }

    const buffer = decodeBase64Payload(contentBase64);
    if (!buffer.length) {
      return res.status(400).json({ error: 'Uploaded file was empty' });
    }
    if (buffer.byteLength > MAX_CV_BYTES) {
      return res.status(400).json({ error: 'File too large. Maximum size is 10MB.' });
    }

    const sampleBuffer = buffer.subarray(0, Math.min(buffer.length, 4096));
    const detectedType = await getFileType(sampleBuffer);
    if (!isAllowedCvFile({
      fileName,
      declaredMimeType: fileType || null,
      detectedMimeType: detectedType?.mime || null,
      sampleBuffer
    })) {
      return res.status(400).json({
        error: 'Invalid file type. Only PDF and Word documents are allowed.'
      });
    }

    const applicantId = randomUUID();
    const key = buildCvKey(applicantId, ext, storageMode);
    const resolvedFileType = detectedType?.mime || fileType || getMimeTypeFromExtension(ext);

    if (storageMode === 's3') {
      await uploadBuffer(key, buffer, resolvedFileType);
    } else {
      const absolutePath = resolveLocalCvPath(key);
      await fs.mkdir(path.dirname(absolutePath), { recursive: true });
      await fs.writeFile(absolutePath, buffer);
    }

    await prisma.fileUploadVerification.create({
      data: {
        key,
        applicantId,
        verified: true,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000)
      }
    });

    const payload = { key, applicantId, fileType: resolvedFileType };
    res.json({ ok: true, ...payload, data: payload });
  } catch (e) { next(e); }
});

// ============================================
// VERIFY UPLOADED FILE (with database attestation check)
// ============================================
const verifyBody = z.object({
  key: z.string().min(1).max(500)
});

r.post('/verify-upload', verifyLimiter, async (req, res, next) => {
  try {
    const { key } = verifyBody.parse(req.body);
    
    // 1. Check database for this key (replaces Map check)
    const verification = await prisma.fileUploadVerification.findUnique({
      where: { key }
    });
    
    if (!verification) {
      return res.status(403).json({ 
        error: 'Invalid or expired verification request' 
      });
    }

    // Check if expired
    if (verification.expiresAt < new Date()) {
      return res.status(403).json({ 
        error: 'Verification expired. Please upload again.' 
      });
    }

    // Check if already verified
    if (verification.verified) {
      return res.status(400).json({ 
        error: 'This file has already been verified' 
      });
    }

    // 2. Validate key prefix
    if (!key.startsWith('cv/')) {
      return res.status(400).json({ error: 'Invalid key format' });
    }

    requireS3Config();
    const s3 = getS3Client();
    const bucket = env.s3Bucket;
    const maxSize = MAX_CV_BYTES;
    let headResponse: { ContentType?: string; ContentLength?: number } | null = null;

    // 3. Check file size BEFORE downloading (using HEAD request)
    try {
      const headCmd = new HeadObjectCommand({ 
        Bucket: bucket,
        Key: key 
      });
      headResponse = await s3.send(headCmd);
      
      if (!headResponse.ContentLength || headResponse.ContentLength > maxSize) {
        // Delete oversized file
        await s3.send(new DeleteObjectCommand({ 
          Bucket: bucket,
          Key: key 
        }));
        return res.status(400).json({ 
          error: 'File too large. Maximum size is 10MB.' 
        });
      }
    } catch (headError: any) {
      if (headError.name === 'NotFound') {
        return res.status(404).json({ error: 'File not found' });
      }
      throw headError;
    }

    // 4. Download only first 4KB for file type detection (not entire file!)
    const getCmd = new GetObjectCommand({ 
      Bucket: bucket,
      Key: key,
      Range: 'bytes=0-4095' // Only first 4KB
    });
    
    const response = await s3.send(getCmd);
    
    if (!response.Body) {
      return res.status(400).json({ error: 'File not found' });
    }

    // Convert stream to buffer (max 4KB)
    const buffer = await streamToBuffer(response.Body as Readable, 4096);
    
    // 5. Check actual file type from buffer
    const type = await getFileType(buffer);
      
    const declaredMimeType = typeof headResponse?.ContentType === 'string' ? headResponse.ContentType : null;
    if (!isAllowedCvFile({
      fileName: key,
      declaredMimeType,
      detectedMimeType: type?.mime || null,
      sampleBuffer: buffer
    })) {
      // Delete the invalid file from S3
      const deleteCmd = new DeleteObjectCommand({ 
        Bucket: bucket,
        Key: key 
      });
      await s3.send(deleteCmd);
      
      return res.status(400).json({ 
        error: 'Invalid file type. Only PDF and Word documents are allowed.' 
      });
    }
    
    // ✅ Mark as verified in database
    await prisma.fileUploadVerification.update({
      where: { key },
      data: { verified: true }
    });
    
    const resolvedFileType = type?.mime || declaredMimeType || getMimeTypeFromExtension(getCvExtension(key));
    res.json({ ok: true, fileType: resolvedFileType, data: { fileType: resolvedFileType } });
  } catch (error) {
    console.error('File verification error:', error);
    next(error);
  }
});

// ============================================
// CREATE APPLICATION WITH EMAIL NOTIFICATIONS
// ============================================
const roleWithExperience = z.object({
  role: z.string().min(1).max(50),
  experienceLevel: z.string().min(1).max(50)
});

const createBody = z.object({
  applicantId: z.string().uuid(),
  firstName: z.string().min(1).max(100).trim(),
  lastName: z.string().min(1).max(100).trim(),
  email: z.string().email().max(255).toLowerCase(),
  phone: optionalString(20),
  rightToWorkUk: z.boolean().optional(),
  roles: z.array(roleWithExperience).min(1).max(16),
  // Optional since Dec 2026: people can apply without a CV.
  cvKey: z.string().min(1).max(500).optional(),
  cvOriginalName: z.string().max(255).optional(),
  cvFileSize: z.number().int().positive().max(10485760).optional(),
  cvMimeType: z.string().max(100).optional(),
  source: z.string().max(100).optional(),
  // Date of birth is no longer asked for on the public form: the 18+ tick
  // covers eligibility, and the privacy notice says we don't collect it here.
  // It is taken at onboarding instead. Existing values are left untouched.
  postcode: requiredString(24),
  preferredJobTypes: z.array(preferredJobTypeSchema).max(preferredJobTypeValues.length).optional(),
  bio: optionalSanitizedString(300),
  availability: optionalSanitizedString(80),
  yearsExperience: z.number().int().min(0).max(40).optional()
});

const applicationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5,
  message: { error: 'Too many application submissions. Please try again later.' }
});

r.post('/', applicationLimiter, async (req, res, next) => {
  try {
    const d = createBody.parse(req.body);

    // A CV, when sent, must be one this applicant uploaded and we verified.
    if (d.cvKey) {
      if (!d.cvKey.startsWith('cv/')) {
        return res.status(400).json({ error: 'Invalid CV key' });
      }
      const verification = await prisma.fileUploadVerification.findUnique({
        where: { key: d.cvKey }
      });
      if (!verification || !verification.verified) {
        return res.status(400).json({
          error: 'CV must be verified before creating application'
        });
      }
      if (verification.applicantId !== d.applicantId) {
        // Prevent mixing a verified CV key with a different applicantId payload.
        return res.status(400).json({
          error: 'CV verification mismatch. Please upload and verify your CV again.'
        });
      }
    }

    const applicantCreateData = {
      id: d.applicantId,
      firstName: d.firstName,
      lastName: d.lastName,
      email: d.email,
      phone: d.phone ?? null,
      rightToWorkUk: d.rightToWorkUk ?? null,
      postcode: d.postcode,
      preferredJobTypes: d.preferredJobTypes && d.preferredJobTypes.length > 0
        ? d.preferredJobTypes.join(',')
        : null,
      bio: d.bio ?? null,
      availability: d.availability ?? null,
      yearsExperience: d.yearsExperience ?? null
    };

    const applicantUpdateData: Record<string, unknown> = {
      firstName: d.firstName,
      lastName: d.lastName
    };

    if (d.phone !== undefined) applicantUpdateData.phone = d.phone;
    if (d.rightToWorkUk !== undefined) applicantUpdateData.rightToWorkUk = d.rightToWorkUk;
    applicantUpdateData.postcode = d.postcode;
    if (d.preferredJobTypes !== undefined) {
      applicantUpdateData.preferredJobTypes = d.preferredJobTypes.length > 0
        ? d.preferredJobTypes.join(',')
        : null;
    }
    if (d.bio !== undefined) applicantUpdateData.bio = d.bio;
    if (d.availability !== undefined) applicantUpdateData.availability = d.availability;
    if (d.yearsExperience !== undefined) applicantUpdateData.yearsExperience = d.yearsExperience;

    const applicant = await prisma.applicant.upsert({
      where: { email: d.email },
      update: applicantUpdateData,
      create: applicantCreateData
    });

    const app = await prisma.application.create({
      data: {
        applicant: {
          connect: { id: applicant.id }
        },
        // '' is "no CV", as for people added by hand.
        cvKey: d.cvKey ?? '',
        cvOriginalName: d.cvKey ? d.cvOriginalName ?? null : null,
        cvFileSize: d.cvKey ? d.cvFileSize ?? null : null,
        cvMimeType: d.cvKey ? d.cvMimeType ?? null : null,
        cvUploadedAt: d.cvKey ? new Date() : null,
        source: d.source ?? 'website',
        roles: {
          create: d.roles.map(r => ({
            experienceLevel: r.experienceLevel,
            role: {
              connectOrCreate: {
                where: { name: r.role },
                create: { name: r.role }
              }
            }
          }))
        }
      },
      include: {
        applicant: true,
        roles: {
          include: {
            role: true
          }
        }
      }
    });

    // Send email notifications (async, don't wait)
    // Send to admin
    const roleStrings = d.roles.map(r => `${r.role} (${r.experienceLevel})`);

    sendApplicationNotificationEmail({
      applicantName: `${d.firstName} ${d.lastName}`,
      email: d.email,
      phone: d.phone,
      roles: roleStrings,
      cvOriginalName: d.cvKey ? d.cvOriginalName : undefined,
      applicationId: app.id
    }).catch(err => {
      console.error('[EMAIL] Failed to send admin notification:', err);
    });

    // Send confirmation to applicant
    sendApplicationConfirmationToApplicant({
      to: d.email,
      name: d.firstName,
      roles: roleStrings,
      applicationId: app.id
    }).catch(err => {
      console.error('[EMAIL] Failed to send applicant confirmation:', err);
    });

    // One-time use: reduce the risk of reusing the same verified key in multiple submissions.
    if (d.cvKey) {
      prisma.fileUploadVerification.delete({ where: { key: d.cvKey } }).catch(() => {});
      // Claude reads the CV in the background so Pipeline can sort by experience.
      queueCvAssessment(app.id).catch((err) => console.error('[CV-ASSESS] queue failed:', err));
    }

    console.log(`[APPLICATION] New application: ${app.id}`);
    res.status(201).json({ ok: true, id: app.id, data: { id: app.id } });
  } catch (e) { next(e); }
});

// ============================================
// LIST APPLICATIONS (ADMIN)
// ============================================
const APPLICATION_STATUSES = ['RECEIVED', 'REVIEWING', 'SHORTLISTED', 'REJECTED', 'HIRED'] as const;

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(50),
  status: z.enum(APPLICATION_STATUSES).optional(),
  role: z.string().trim().min(1).max(100).optional(),
  search: z.string().trim().min(1).max(200).optional(),
  location: z.string().trim().min(2).max(100).optional(),
  // A candidate group id (admin Settings > groups); see adminCandidateGroups.ts.
  candidateGroup: z.string().trim().min(1).max(40).optional(),
  // The roster is two different lists doing two different jobs: people you are
  // still deciding about, and people who already work for you. `group` picks
  // one. Omitted, you get the old behaviour — everything but rejected.
  group: z.enum(['pipeline', 'staff']).optional(),
  // Keep rejected applicants out of the active roster unless the rejected pile
  // explicitly asks for them. z.coerce.boolean() treats "false" as truthy.
  includeRejected: z.preprocess((value) => value === true || value === 'true', z.boolean()).default(false),
  sortCol: z.enum(['fullName', 'email', 'phone', 'postcode', 'distance', 'status', 'createdAt', 'experience']).default('createdAt'),
  sortDir: z.enum(['asc', 'desc']).default('desc')
});

// ============================================
// MANUALLY ADD A CANDIDATE TO THE ROSTER (ADMIN)
// ============================================
// Admin-entered candidates, sourced off-platform, get one Application row
// same as a public applicant — no separate "profile only" record type.
const manualCreateBody = z.object({
  firstName: z.string().min(1).max(100).trim(),
  lastName: z.string().min(1).max(100).trim(),
  email: z.string().email().max(255).toLowerCase(),
  phone: optionalString(20),
  postcode: optionalString(24),
  roles: z.array(roleWithExperience).min(1).max(10),
  status: z.enum(APPLICATION_STATUSES).default('RECEIVED'),
  source: z.string().max(100).optional(),
  notes: optionalSanitizedString(2000)
});

r.post('/manual', adminAuth, async (req, res, next) => {
  try {
    const d = manualCreateBody.parse(req.body);

    const applicant = await prisma.applicant.upsert({
      where: { email: d.email },
      update: {
        firstName: d.firstName,
        lastName: d.lastName,
        ...(d.phone !== undefined ? { phone: d.phone } : {}),
        ...(d.postcode !== undefined ? { postcode: d.postcode } : {})
      },
      create: {
        firstName: d.firstName,
        lastName: d.lastName,
        email: d.email,
        phone: d.phone ?? null,
        postcode: d.postcode ?? null
      }
    });

    const app = await prisma.application.create({
      data: {
        applicant: { connect: { id: applicant.id } },
        cvKey: '',
        source: d.source ?? 'manual',
        status: d.status,
        notes: d.notes ?? null,
        roles: {
          create: d.roles.map(r => ({
            experienceLevel: r.experienceLevel,
            role: {
              connectOrCreate: {
                where: { name: r.role },
                create: { name: r.role }
              }
            }
          }))
        }
      },
      include: {
        applicant: true,
        roles: { include: { role: true } }
      }
    });

    const adminUsername = (req.session as any)?.username || 'admin';
    console.log(`[APPLICATION] Manually added by ${adminUsername}: ${app.id}`);
    res.status(201).json({ ok: true, id: app.id, data: { id: app.id } });
  } catch (e) { next(e); }
});

const statsQuerySchema = z.object({
  role: z.string().trim().min(1).max(100).optional(),
  candidateGroup: z.string().trim().min(1).max(40).optional(),
  search: z.string().trim().min(1).max(200).optional()
});

// A role filter is a label ("Bar staff"); match every stored name grouped
// under it, old wording included. See services/roleGroups.ts.
async function resolveRoleNames(role?: string) {
  if (!role) return undefined;
  const stored = await prisma.role.findMany({ select: { name: true } });
  const names = roleNamesForLabel(role, stored.map((r) => r.name));
  return names.length ? names : [role];
}

const PIPELINE_STATUSES = ['RECEIVED', 'REVIEWING', 'SHORTLISTED'] as const;

function buildApplicationWhere(filters: { status?: string; roleNames?: string[]; search?: string; candidateGroup?: string; group?: 'pipeline' | 'staff'; includeRejected?: boolean; excludeScreening?: boolean }) {
  const where: any = {};
  // CVs Claude flagged wait in Inbox > Screening until someone decides.
  if (filters.excludeScreening) where.AND = [NOT_IN_SCREENING];
  // An explicit status is always narrower than a group, so it wins.
  if (filters.status) where.status = filters.status;
  else if (filters.group === 'staff') where.status = 'HIRED';
  else if (filters.group === 'pipeline') where.status = { in: [...PIPELINE_STATUSES] };
  else if (!filters.includeRejected) where.status = { not: 'REJECTED' };
  if (filters.roleNames) {
    where.roles = { some: { role: { name: { in: filters.roleNames, mode: 'insensitive' } } } };
  }
  const applicantConditions: any[] = [];
  if (filters.candidateGroup) {
    applicantConditions.push({ groups: { some: { groupId: filters.candidateGroup } } });
  }
  if (filters.search) {
    applicantConditions.push({
      OR: [
        { firstName: { contains: filters.search, mode: 'insensitive' } },
        { lastName: { contains: filters.search, mode: 'insensitive' } },
        { email: { contains: filters.search, mode: 'insensitive' } },
        { phone: { contains: filters.search, mode: 'insensitive' } }
      ]
    });
  }
  if (applicantConditions.length) where.applicant = { AND: applicantConditions };
  return where;
}

function buildApplicationOrderBy(sortCol: string, sortDir: 'asc' | 'desc') {
  switch (sortCol) {
    case 'fullName': return [{ applicant: { firstName: sortDir } }, { applicant: { lastName: sortDir } }];
    case 'email': return { applicant: { email: sortDir } };
    case 'phone': return { applicant: { phone: sortDir } };
    case 'postcode': return { applicant: { postcode: sortDir } };
    case 'status': return { status: sortDir };
    // Claude's CV score (services/cvAssessment.ts); CVs not read yet sort last either way.
    case 'experience': return [{ cvAssessment: { score: { sort: sortDir, nulls: 'last' } } }, { createdAt: 'desc' }, { id: 'desc' }];
    // createdAt alone is not unique; the tie-breaker keeps pagination stable
    // so newly submitted applications cannot be skipped between pages.
    default: return [{ createdAt: sortDir }, { id: sortDir }];
  }
}

type PostcodePoint = { latitude: number; longitude: number };
const POSTCODE_LOOKUP_BASE_URL = 'https://api.postcodes.io';
const POSTCODE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const postcodeCache = new Map<string, { expiresAt: number; point: PostcodePoint | null }>();

function normalisePostcode(value: string) {
  return value.trim().replace(/\s+/g, '').toUpperCase();
}

function readCachedPostcode(key: string) {
  const cached = postcodeCache.get(key);
  if (!cached || cached.expiresAt < Date.now()) return undefined;
  return cached.point;
}

function cachePostcode(key: string, point: PostcodePoint | null) {
  postcodeCache.set(key, { point, expiresAt: Date.now() + POSTCODE_CACHE_TTL_MS });
}

function toPostcodePoint(result: any): PostcodePoint | null {
  const latitude = Number(result?.latitude);
  const longitude = Number(result?.longitude);
  return Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : null;
}

async function lookupLocation(location: string): Promise<PostcodePoint | null> {
  const key = normalisePostcode(location);
  const cached = readCachedPostcode(key);
  if (cached !== undefined) return cached;

  const path = /^([A-Z]{1,2}\d[A-Z\d]?)$/.test(key) ? '/outcodes/' : '/postcodes/';
  const response = await fetch(POSTCODE_LOOKUP_BASE_URL + path + encodeURIComponent(key), {
    signal: AbortSignal.timeout(5000)
  });
  if (response.status === 404) {
    cachePostcode(key, null);
    return null;
  }
  if (!response.ok) throw new Error('Location lookup is temporarily unavailable');
  const payload = await response.json() as any;
  const point = toPostcodePoint(payload.result);
  cachePostcode(key, point);
  return point;
}

async function lookupApplicantPostcodes(postcodes: string[]) {
  const points = new Map<string, PostcodePoint | null>();
  const uncached = postcodes.filter((postcode) => {
    const cached = readCachedPostcode(postcode);
    if (cached === undefined) return true;
    points.set(postcode, cached);
    return false;
  });

  for (let index = 0; index < uncached.length; index += 100) {
    const batch = uncached.slice(index, index + 100);
    const response = await fetch(POSTCODE_LOOKUP_BASE_URL + '/postcodes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ postcodes: batch }),
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) throw new Error('Location lookup is temporarily unavailable');
    const payload = await response.json() as any;
    for (const item of payload.result || []) {
      const key = normalisePostcode(String(item.query || ''));
      const point = toPostcodePoint(item.result);
      cachePostcode(key, point);
      points.set(key, point);
    }
  }
  return points;
}

function distanceInMiles(from: PostcodePoint, to: PostcodePoint) {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const earthRadiusMiles = 3958.8;
  const latitudeDelta = radians(to.latitude - from.latitude);
  const longitudeDelta = radians(to.longitude - from.longitude);
  const a = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(radians(from.latitude)) * Math.cos(radians(to.latitude)) * Math.sin(longitudeDelta / 2) ** 2;
  return earthRadiusMiles * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// When each row's applicant was last sent a pipeline email, from the delivery log.
/** Adds photoUrl: the worker's profile photo, for rows whose applicant has a login with one. */
async function withPhotos<T extends { account: { userId?: string } }>(rows: T[]): Promise<Array<T & { photoUrl: string | null }>> {
  const urls = await staffPhotoUrls(rows.map((row) => row.account.userId));
  return rows.map((row) => ({ ...row, photoUrl: (row.account.userId && urls.get(row.account.userId)) || null }));
}

async function withLastEmailed<T extends { email: string }>(rows: T[]): Promise<Array<T & { lastEmailedAt: Date | null }>> {
  const emails = [...new Set(rows.map((row) => row.email).filter(Boolean))];
  const sent = emails.length
    ? await prisma.email.groupBy({
        by: ['to'],
        where: { emailType: 'applicant-message', to: { in: emails } },
        _max: { createdAt: true }
      })
    : [];
  const last = new Map(sent.map((row) => [row.to, row._max.createdAt]));
  return rows.map((row) => ({ ...row, lastEmailedAt: last.get(row.email) ?? null }));
}

// What the list needs of each application (with the per-role CV score inputs).
const LIST_INCLUDE = {
  applicant: {
    include: {
      user: { select: { id: true, email: true, emailVerified: true, mustChangePassword: true, lastLoginAt: true } },
      rightToWorkChecks: { select: { outcome: true, expiresAt: true, checkedAt: true, checkedBy: true } },
      groups: { select: { group: { select: { id: true, name: true } } } }
    }
  },
  roles: { include: { role: true } },
  cvAssessment: CV_ASSESSMENT_LIST_SELECT
} as const;

function shapeApplicationListItem(app: any, roleNames?: string[]) {
  return {
    id: app.id,
    applicantId: app.applicant.id,
    createdAt: app.createdAt,
    updatedAt: app.updatedAt,
    firstName: app.applicant.firstName,
    lastName: app.applicant.lastName,
    email: app.applicant.email,
    phone: app.applicant.phone ?? '',
    postcode: app.applicant.postcode ?? '',
    roles: app.roles.map((role: any) => ({
      name: role.role.name,
      experienceLevel: role.experienceLevel ?? null
    })),
    cvUrl: app.cvKey,
    cvKey: app.cvKey,
    cvOriginalName: app.cvOriginalName ?? null,
    cvFileSize: app.cvFileSize ?? null,
    cvMimeType: app.cvMimeType ?? null,
    cvUploadedAt: app.cvUploadedAt ?? null,
    source: app.source,
    status: app.status,
    groups: shapeGroups(app.applicant.groups),
    account: shapeRosterAccount(app.applicant.user),
    rightToWork: summariseChecks(app.applicant.rightToWorkChecks ?? []),
    experience: shapeCvAssessmentSummary(app, roleNames)
  };
}

function shapeGroups(groups: any[] | undefined) {
  return (groups || []).map((m: any) => ({ id: m.group.id, name: m.group.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function shapeApplicationDetail(app: any) {
  let cvUrl: string | null = null;
  const lastUpdatedAt =
    app.applicant?.updatedAt && app.applicant.updatedAt > app.updatedAt
      ? app.applicant.updatedAt
      : app.updatedAt;

  if (app.cvKey) {
    if (isLocalCvKey(app.cvKey)) {
      cvUrl = buildLocalCvUrl(app.id);
    } else {
      try {
        cvUrl = await presignDownload(app.cvKey);
      } catch (error) {
        console.error(`[CV] Failed to presign download for application ${app.id}:`, error);
      }
    }
  }

  return {
    id: app.id,
    applicantId: app.applicant.id,
    createdAt: app.createdAt,
    updatedAt: app.updatedAt,
    lastUpdatedAt,
    status: app.status,
    source: app.source ?? null,
    notes: app.notes ?? '',
    cvUrl,
    cvKey: app.cvKey,
    cvOriginalName: app.cvOriginalName ?? null,
    cvFileSize: app.cvFileSize ?? null,
    cvMimeType: app.cvMimeType ?? null,
    cvUploadedAt: app.cvUploadedAt ?? null,
    cvAssessment: shapeCvAssessmentDetail(app),
    roles: app.roles.map((role: any) => ({
      id: role.role.id,
      name: role.role.name,
      experienceLevel: role.experienceLevel ?? null
    })),
    applicant: {
      id: app.applicant.id,
      firstName: app.applicant.firstName,
      lastName: app.applicant.lastName,
      fullName: `${app.applicant.firstName} ${app.applicant.lastName}`.trim(),
      email: app.applicant.email,
      phone: app.applicant.phone ?? '',
      staffTier: app.applicant.staffTier ?? 'STANDARD',
      hourlyRate: app.applicant.hourlyRate?.toString() ?? null,
      bio: app.applicant.bio ?? '',
      availability: app.applicant.availability ?? '',
      profileVisible: Boolean(app.applicant.profileVisible),
      yearsExperience: app.applicant.yearsExperience ?? null,
      promotedToGoldAt: app.applicant.promotedToGoldAt ?? null,
      totalBookings: app.applicant.totalBookings ?? 0,
      averageRating: app.applicant.averageRating?.toString() ?? null,
      dateOfBirth: app.applicant.dateOfBirth ?? null,
      postcode: app.applicant.postcode ?? '',
      preferredJobTypes: splitCommaSeparated(app.applicant.preferredJobTypes)
    },
    groups: shapeGroups(app.applicant.groups),
    account: shapeRosterAccount(app.applicant.user)
  };
}

r.get('/', adminAuth, async (req, res, next) => {
  try {
    const query = listQuerySchema.parse(req.query);
    const roleNames = await resolveRoleNames(query.role);
    const where = buildApplicationWhere({ ...query, roleNames, excludeScreening: true });
    const orderBy = buildApplicationOrderBy(query.sortCol, query.sortDir) as any;
    // With a role filter, the Experience score shown is for that role.
    const shapeItem = (app: any) => shapeApplicationListItem(app, roleNames);

    // Experience for one role: the per-role score lives in the assessment's
    // JSON, so rank in memory, as the location search does. CVs not read yet last.
    if (query.sortCol === 'experience' && roleNames && !query.location) {
      const apps = await prisma.application.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], include: LIST_INCLUDE });
      const dir = query.sortDir === 'asc' ? 1 : -1;
      const ranked = apps
        .map((app) => ({ app, score: shapeCvAssessmentSummary(app, roleNames)?.score ?? null }))
        .sort((a, b) => (a.score === null ? 1 : 0) - (b.score === null ? 1 : 0) || dir * ((a.score ?? 0) - (b.score ?? 0)));
      const total = ranked.length;
      const start = (query.page - 1) * query.limit;
      const shaped = ranked.slice(start, start + query.limit).map(({ app }) => shapeItem(app));
      const payload = { applications: await withPhotos(await withLastEmailed(shaped)), pagination: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) } };
      return res.json({ ok: true, ...payload, data: payload });
    }

    if (query.location) {
      const searchPoint = await lookupLocation(query.location);
      if (!searchPoint) return res.status(400).json({ error: 'Enter a valid UK postcode or area, such as SW1A 1AA or SW1A.' });

      const apps = await prisma.application.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        include: LIST_INCLUDE
      });
      const postcodes = [...new Set(apps.map((app) => normalisePostcode(app.applicant.postcode || '')).filter(Boolean))];
      const postcodePoints = await lookupApplicantPostcodes(postcodes);
      const ranked = apps.map((app) => {
        const point = postcodePoints.get(normalisePostcode(app.applicant.postcode || ''));
        return { app, distanceMiles: point ? distanceInMiles(searchPoint, point) : null };
      }).sort((a, b) => (a.distanceMiles ?? Infinity) - (b.distanceMiles ?? Infinity)
        || Number(b.app.createdAt) - Number(a.app.createdAt));
      const total = ranked.length;
      const start = (query.page - 1) * query.limit;
      const shaped = ranked.slice(start, start + query.limit).map(({ app, distanceMiles }) => ({
        ...shapeItem(app),
        distanceMiles: distanceMiles === null ? null : Math.round(distanceMiles * 10) / 10
      }));
      const payload = { applications: await withPhotos(await withLastEmailed(shaped)), pagination: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) } };
      return res.json({ ok: true, ...payload, data: payload });
    }

    const skip = (query.page - 1) * query.limit;

    const [apps, total] = await Promise.all([
      prisma.application.findMany({
        where,
        orderBy,
        skip,
        take: query.limit,
        include: {
          applicant: {
            include: {
              user: {
                select: {
                  id: true,
                  email: true,
                  emailVerified: true,
                  mustChangePassword: true,
                  lastLoginAt: true
                }
              },
              rightToWorkChecks: {
                select: { outcome: true, expiresAt: true, checkedAt: true, checkedBy: true }
              },
              groups: { select: { group: { select: { id: true, name: true } } } }
            }
          },
          roles: {
            include: {
              role: true
            }
          },
          cvAssessment: CV_ASSESSMENT_LIST_SELECT
        }
      }),
      prisma.application.count({ where })
    ]);

    const shaped = apps.map(shapeItem);

    const payload = {
      applications: await withPhotos(await withLastEmailed(shaped)),
      pagination: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) }
    };

    res.json({ ok: true, ...payload, data: payload });
  } catch (e) { next(e); }
});

// ============================================
// STATUS COUNTS (ADMIN) — DB aggregate, honours filters, ignores pagination
// ============================================
r.get('/stats', adminAuth, async (req, res, next) => {
  try {
    const query = statsQuerySchema.parse(req.query);
    const where = buildApplicationWhere({ roleNames: await resolveRoleNames(query.role), search: query.search, candidateGroup: query.candidateGroup, includeRejected: true, excludeScreening: true });

    const grouped = await prisma.application.groupBy({
      by: ['status'],
      where,
      _count: { _all: true }
    });

    const counts: Record<string, number> = Object.fromEntries(APPLICATION_STATUSES.map((s) => [s, 0]));
    let total = 0;
    for (const row of grouped) {
      counts[row.status] = row._count._all;
      total += row._count._all;
    }

    const payload = { total, counts };
    res.json({ ok: true, ...payload, data: payload });
  } catch (e) { next(e); }
});

// ============================================
// ROLE FILTER OPTIONS (ADMIN) — built from the roles people actually applied
// for, so a reworded apply form shows up in the filters on its own.
// ?group=pipeline|staff narrows the counts to that list.
// ============================================
// The employment contract sent with the pipeline email (content/contracts/),
// typeset from VERGO_Zero_Hours_Employment_Contract.docx with the company details filled in.
// Replace the PDF there to change what goes out. Admin-only: opened from the
// email window so you can check it before sending.
const EMPLOYMENT_CONTRACT = {
  path: path.join(process.cwd(), 'content', 'contracts', 'employment-contract.pdf'),
  filename: 'VERGO Zero Hours Employment Contract.pdf'
};

r.get('/employment-contract', adminAuth, async (_req, res, next) => {
  try {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${EMPLOYMENT_CONTRACT.filename}"`);
    res.send(await fs.readFile(EMPLOYMENT_CONTRACT.path));
  } catch (e) { next(e); }
});

r.get('/roles', adminAuth, async (req, res, next) => {
  try {
    const group = req.query.group === 'staff' ? 'staff' : req.query.group === 'pipeline' ? 'pipeline' : undefined;
    const where = buildApplicationWhere({ group, includeRejected: true });
    const roles = await prisma.role.findMany({
      select: { name: true, _count: { select: { applications: { where: { application: where } } } } }
    });
    const options = groupRoleCounts(roles.map((r) => ({ name: r.name, count: r._count.applications })));
    res.json({ ok: true, roles: options, data: { roles: options } });
  } catch (e) { next(e); }
});

// ============================================
// GET CV LINK (ADMIN)
// ============================================
r.get('/:id/cv/file', adminAuth, async (req, res, next) => {
  try {
    const app = await prisma.application.findUnique({ where: { id: req.params.id } });
    if (!app) {
      return res.status(404).json({ error: 'Application not found' });
    }
    if (!app.cvKey || !isLocalCvKey(app.cvKey)) {
      return res.status(404).json({ error: 'No local CV file found for this application' });
    }

    const filePath = resolveLocalCvPath(app.cvKey);
    await fs.access(filePath);

    const fileName = sanitiseDownloadFileName(app.cvOriginalName || path.basename(filePath));
    const mimeType = app.cvMimeType || getMimeTypeFromExtension(getCvExtension(fileName));
    const isInlineSafe = mimeType === 'application/pdf';
    setNoStoreHeaders(res);
    res.type(mimeType);
    res.setHeader('Content-Disposition', `${isInlineSafe ? 'inline' : 'attachment'}; filename="${fileName}"`);
    res.sendFile(filePath);
  } catch (e: any) {
    if (e?.code === 'ENOENT') {
      return res.status(404).json({ error: 'CV file not found' });
    }
    console.error('[CV] Error streaming local CV:', e);
    next(e);
  }
});

r.get('/:id/cv', adminAuth, async (req, res, next) => {
  try {
    const appId = req.params.id;
    if (!appId || appId === 'undefined' || appId === 'null') {
      return res.status(400).json({ error: 'Invalid application ID' });
    }

    const app = await prisma.application.findUnique({ where: { id: appId } });
    if (!app) {
      return res.status(404).json({ error: 'Application not found' });
    }
    if (!app.cvKey) {
      return res.status(404).json({ error: 'No CV on file for this application' });
    }

    if (isLocalCvKey(app.cvKey)) {
      const url = buildLocalCvUrl(appId);
      return res.json({ ok: true, signedUrl: url, url, data: { signedUrl: url, url } });
    }

    const url = await presignDownload(app.cvKey);

    // Return as signedUrl for consistency with frontend expectations
    res.json({ ok: true, signedUrl: url, url, data: { signedUrl: url, url } });
  } catch (e) {
    console.error('[CV] Error fetching CV:', e);
    next(e);
  }
});

// ============================================
// GET ONE APPLICATION (ADMIN)
// ============================================
r.get('/:id', adminAuth, async (req, res, next) => {
  try {
    const app = await prisma.application.findUnique({
      where: { id: req.params.id },
      include: {
        applicant: {
          include: {
            groups: { select: { group: { select: { id: true, name: true } } } },
            user: {
              select: {
                id: true,
                applicantId: true,
                emailVerified: true,
                mustChangePassword: true,
                lastLoginAt: true
              }
            }
          }
        },
        roles: {
          include: {
            role: true
          }
        },
        cvAssessment: true
      }
    });
    if (!app) {
      return res.status(404).json({ error: 'Application not found' });
    }

    const [payload] = await withPhotos([await shapeApplicationDetail(app)]);
    res.json({ ok: true, application: payload, data: payload });
  } catch (e) { next(e); }
});

// ============================================
// UPDATE NOTES (ADMIN)
// ============================================
const notesBody = z.object({
  notes: z.string().max(2000).transform(stripHtml)
});

r.patch('/:id/notes', adminAuth, async (req, res, next) => {
  try {
    const parsed = notesBody.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid payload', issues: parsed.error.issues });
    }

    const existing = await prisma.application.findUnique({
      where: { id: req.params.id },
      select: { id: true }
    });

    if (!existing) {
      return res.status(404).json({ error: 'Application not found' });
    }

    const app = await prisma.application.update({
      where: { id: existing.id },
      data: { notes: parsed.data.notes || null }
    });

    const adminUsername = (req.session as any)?.username || 'admin';
    authLogger.info({ action: 'application_notes_updated', admin: adminUsername, applicationId: req.params.id }, 'Admin updated application notes');

    res.json({
      ok: true,
      notes: app.notes ?? '',
      updatedAt: app.updatedAt,
      data: { notes: app.notes ?? '', updatedAt: app.updatedAt }
    });
  } catch (e) { next(e); }
});

// ============================================
// UPDATE STATUS (ADMIN)
// ============================================
const updateStatusBody = z.object({
  status: z.enum(['RECEIVED','REVIEWING','SHORTLISTED','REJECTED','HIRED'])
});

function generateTemporaryPassword(length = 12) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  return Array.from({ length }, () => alphabet[crypto.randomInt(0, alphabet.length)]).join('');
}

function shapeRosterAccount(user: {
  id: string;
  /** The address they log in with, where the query fetched it (People > Staff). */
  email?: string;
  emailVerified: boolean;
  mustChangePassword: boolean;
  lastLoginAt: Date | null;
} | null | undefined) {
  if (!user) {
    return {
      exists: false,
      status: 'NOT_CREATED',
      label: 'No login email sent'
    };
  }

  return {
    exists: true,
    userId: user.id,
    email: user.email ?? null,
    status: user.mustChangePassword ? 'PENDING_FIRST_LOGIN' : 'ACTIVE',
    label: user.mustChangePassword ? 'Login email sent' : 'Account active',
    emailVerified: user.emailVerified,
    mustChangePassword: user.mustChangePassword,
    lastLoginAt: user.lastLoginAt
  };
}

r.patch('/:id/status', adminAuth, async (req, res, next) => {
  try {
    const parsed = updateStatusBody.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid payload', issues: parsed.error.issues });
    }

    const existing = await prisma.application.findUnique({
      where: { id: req.params.id },
      select: { id: true }
    });

    if (!existing) {
      return res.status(404).json({ error: 'Application not found' });
    }

    const app = await prisma.application.update({
      where: { id: existing.id },
      data: { status: parsed.data.status as any }
    });

    const adminUsername = (req.session as any)?.username || "admin";
    // A status set by hand is the decision on any Screening flag: rejected,
    // or kept (back into Pipeline) for anything else.
    await prisma.cvAssessment.updateMany({
      where: { applicationId: app.id, suggestReject: true, reviewedAt: null },
      data: { reviewDecision: parsed.data.status === 'REJECTED' ? 'REJECTED' : 'KEPT', reviewedAt: new Date(), reviewedBy: String(adminUsername).slice(0, 100) }
    });
    authLogger.info({ action: 'application_status_changed', admin: adminUsername, applicationId: req.params.id, status: parsed.data.status }, 'Admin changed application status');

    // Hiring sends nothing. The offer has often already gone out by text, so
    // the welcome / right-to-work request email is a separate button
    // (POST /api/v1/admin/right-to-work/:applicantId/request) pressed by choice.
    res.json({
      ok: true,
      id: app.id,
      status: app.status,
      data: { id: app.id, status: app.status }
    });
  } catch (e) { next(e); }
});

// ============================================
// DELETE APPLICATION (ADMIN)
// ============================================
// Removes the application and its CV. The applicant record stays: it can carry
// right-to-work evidence (kept by law) and a worker login.
r.delete('/:id', adminAuth, async (req, res, next) => {
  try {
    const existing = await prisma.application.findUnique({
      where: { id: req.params.id },
      select: { id: true, cvKey: true, applicantId: true }
    });
    if (!existing) {
      return res.status(404).json({ error: 'Application not found' });
    }

    await prisma.application.delete({ where: { id: existing.id } });

    // The same file can back another application from the same person.
    if (existing.cvKey) {
      const stillUsed = await prisma.application.count({ where: { cvKey: existing.cvKey } });
      if (!stillUsed) {
        deleteStoredCv(existing.cvKey).catch((err) => console.error('[CV] delete after application delete:', err));
      }
    }

    const adminUsername = (req.session as any)?.username || "admin";
    authLogger.info({ action: 'application_deleted', admin: adminUsername, applicationId: existing.id, applicantId: existing.applicantId }, 'Admin deleted application');

    res.json({ ok: true, id: existing.id, data: { id: existing.id, deleted: true } });
  } catch (e) { next(e); }
});

// ============================================
// DELETE PERSON (ADMIN)
// ============================================
// Removes someone entirely: every application and CV, their worker login and
// profile, and their candidate record. Meant for people hired by mistake or
// who never started. Nothing is emailed. Refused while they have anything we
// must keep or that would silently vanish with them: right-to-work checks,
// issued documents, bookings, worked or confirmed shifts, payments, direct-hire
// records. Those people stay on the roster (reject or deactivate them instead).
r.delete('/:id/person', adminAuth, async (req, res, next) => {
  try {
    const app = await prisma.application.findUnique({
      where: { id: req.params.id },
      select: {
        applicant: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            applications: { select: { id: true, cvKey: true } },
            user: { select: { id: true } },
            _count: { select: { rightToWorkChecks: true } }
          }
        }
      }
    });
    if (!app) {
      return res.status(404).json({ error: 'Application not found' });
    }
    const applicant = app.applicant;
    const userId = applicant.user?.id ?? null;

    const blockers: string[] = [];
    if (applicant._count.rightToWorkChecks) blockers.push(`${applicant._count.rightToWorkChecks} right-to-work check(s)`);
    if (userId) {
      const [bookings, templates, assignments, confirmed, documents, payments, directHire] = await Promise.all([
        prisma.booking.count({ where: { staffId: userId } }),
        prisma.bookingTemplate.count({ where: { staffId: userId } }),
        prisma.jobAssignment.count({ where: { userId } }),
        prisma.jobApplication.count({ where: { userId, status: 'CONFIRMED' } }),
        prisma.workerDocument.count({ where: { userId } }),
        prisma.historicPayment.count({ where: { userId } }),
        prisma.directHireTracking.count({ where: { userId } })
      ]);
      if (bookings) blockers.push(`${bookings} booking(s)`);
      if (templates) blockers.push(`${templates} repeat-booking template(s)`);
      if (assignments) blockers.push(`${assignments} shift assignment(s)`);
      if (confirmed) blockers.push(`${confirmed} confirmed shift application(s)`);
      if (documents) blockers.push(`${documents} issued document(s)`);
      if (payments) blockers.push(`${payments} payment record(s)`);
      if (directHire) blockers.push(`${directHire} direct-hire record(s)`);
    }
    if (blockers.length) {
      return res.status(409).json({
        error: `${applicant.firstName} ${applicant.lastName} has ${blockers.join(', ')}, so they can't be deleted. Reject them or mark them inactive instead.`
      });
    }

    const applicationIds = applicant.applications.map((a) => a.id);
    await prisma.$transaction(async (tx) => {
      if (userId) {
        await tx.workerProfile.deleteMany({ where: { userId } });
        await tx.emailPreferences.deleteMany({ where: { userId } });
        // Tokens, shift applications, invites, availability, saved jobs and
        // document links cascade with the user.
        await tx.user.delete({ where: { id: userId } });
      }
      await tx.application.deleteMany({ where: { applicantId: applicant.id } });
      await tx.fileUploadVerification.deleteMany({ where: { applicantId: applicant.id } });
      await tx.applicant.delete({ where: { id: applicant.id } });
    });

    const cvKeys = [...new Set(applicant.applications.map((a) => a.cvKey).filter((k): k is string => Boolean(k)))];
    for (const key of cvKeys) {
      deleteStoredCv(key).catch((err) => console.error('[CV] delete after person delete:', err));
    }

    const adminUsername = (req.session as any)?.username || "admin";
    authLogger.info({ action: 'person_deleted', admin: adminUsername, applicantId: applicant.id, userId, applicationIds }, 'Admin deleted person');

    res.json({ ok: true, id: applicant.id, data: { id: applicant.id, deleted: true } });
  } catch (e) { next(e); }
});

// ============================================
// SEND ROSTER LOGIN EMAIL (ADMIN)
// ============================================
r.post('/:id/roster-approval-email', adminAuth, async (req, res, next) => {
  try {
    const app = await prisma.application.findUnique({
      where: { id: req.params.id },
      include: {
        applicant: {
          include: {
            user: {
              select: {
                id: true,
                applicantId: true,
                emailVerified: true,
                mustChangePassword: true,
                lastLoginAt: true
              }
            }
          }
        },
        roles: { select: { role: { select: { name: true } } } }
      }
    });

    if (!app) {
      return res.status(404).json({ error: 'Application not found' });
    }

    if (app.status !== 'HIRED') {
      return res.status(409).json({ error: 'Only hired applicants can be sent a roster login email.' });
    }

    const existingUser = app.applicant.user ?? await prisma.user.findUnique({
      where: { email: app.applicant.email },
      select: {
        id: true,
        applicantId: true,
        emailVerified: true,
        mustChangePassword: true,
        lastLoginAt: true
      }
    });

    if (existingUser?.applicantId && existingUser.applicantId !== app.applicant.id) {
      return res.status(409).json({ error: 'A different applicant is already linked to this user email.' });
    }

    if (existingUser && !existingUser.mustChangePassword) {
      return res.status(409).json({
        error: 'This worker has already completed first sign-in.',
        account: shapeRosterAccount(existingUser),
        data: { account: shapeRosterAccount(existingUser) }
      });
    }

    const tempPassword = generateTemporaryPassword();
    const passwordHash = await bcrypt.hash(tempPassword, 12);

    const user = existingUser
      ? await prisma.user.update({
          where: { id: existingUser.id },
          data: {
            passwordHash,
            emailVerified: true,
            applicantId: app.applicant.id,
            mustChangePassword: true,
            verifyToken: null,
            verifyTokenExp: null,
            resetToken: null,
            resetTokenExp: null,
            failedAttempts: 0,
            lockedUntil: null
          },
          select: { id: true, emailVerified: true, mustChangePassword: true, lastLoginAt: true }
        })
      : await prisma.user.create({
          data: {
            email: app.applicant.email,
            passwordHash,
            firstName: app.applicant.firstName,
            lastName: app.applicant.lastName,
            phone: app.applicant.phone,
            emailVerified: true,
            applicantId: app.applicant.id,
            mustChangePassword: true
          },
          select: { id: true, emailVerified: true, mustChangePassword: true, lastLoginAt: true }
        });

    // Hired and given a login means on the staff list: a WorkerProfile is what
    // puts them in Ops > Workers and gives the staff pages their roles and
    // emergency contact. Started with the roles they applied for; an existing
    // record is left exactly as it is.
    await ensureWorkerProfile(prisma, user.id, {
      // Under the apply form's wording ("Bartender" becomes "Bar staff"), so
      // the staff profile ticks them and Ops filters find them.
      roles: [...new Set(app.roles.map((r) => roleGroupLabel(r.role.name)))],
      availabilityNotes: app.applicant.availability || null,
    });

    // The temporary password is never sent anywhere; the worker picks their
    // own through this link, which also clears mustChangePassword.
    const link = await issueSetPasswordLink(user.id);
    const emailResult = await sendRosterApprovalEmail({
      to: app.applicant.email,
      name: app.applicant.firstName,
      email: app.applicant.email,
      tempPassword,
      setPasswordUrl: link.url
    });

    const account = shapeRosterAccount(user);
    const adminUsername = (req.session as any)?.username || 'admin';

    if (!emailResult || !emailResult.success) {
      authLogger.warn({
        action: 'roster_login_email_failed',
        admin: adminUsername,
        applicationId: app.id,
        applicantEmail: app.applicant.email,
        error: emailResult?.error || 'Unknown email error'
      }, 'Admin roster login email failed');

      return res.status(502).json({
        ok: false,
        error: `Account is ready, but the login email did not send: ${emailResult?.error || 'Unknown email error'}`,
        account,
        emailSent: false,
        data: { account, emailSent: false }
      });
    }

    authLogger.info({
      action: 'roster_login_email_sent',
      admin: adminUsername,
      applicationId: app.id,
      applicantEmail: app.applicant.email
    }, 'Admin sent roster login email');

    res.json({
      ok: true,
      message: 'Roster login email sent.',
      account,
      emailSent: true,
      data: { message: 'Roster login email sent.', account, emailSent: true }
    });
  } catch (e) { next(e); }
});

// ============================================
// EMAIL AN APPLICANT (ADMIN)
// A message written in the pipeline. The employment contract is attached unless
// unticked, plus any other file chosen. Replies come back to the public inbox.
// Sent ones show as "Emailed" on the row.
// ============================================
const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024;

const applicantEmailSchema = z.object({
  subject: z.string().trim().min(1, 'Add a subject.').max(200),
  message: z.string().trim().min(1, 'Write a message.').max(10000),
  attachContract: z.boolean().optional().default(false),
  attachment: z.object({
    filename: z.string().trim().min(1).max(150),
    content: z.string().min(1) // base64, no data: prefix
  }).nullish()
});

r.post('/:id/email', adminAuth, async (req, res, next) => {
  try {
    const parsed = applicantEmailSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid email.' });
    }
    const { subject, message, attachContract, attachment } = parsed.data;

    const app = await prisma.application.findUnique({
      where: { id: req.params.id },
      select: { id: true, applicant: { select: { id: true, email: true } } }
    });
    if (!app) return res.status(404).json({ error: 'Application not found' });

    const attachments: Array<{ filename: string; content: Buffer }> = [];
    if (attachContract) {
      attachments.push({ filename: EMPLOYMENT_CONTRACT.filename, content: await fs.readFile(EMPLOYMENT_CONTRACT.path) });
    }
    if (attachment) {
      const content = Buffer.from(attachment.content, 'base64');
      if (!content.length) return res.status(400).json({ error: 'The attached file is empty.' });
      if (content.length > MAX_ATTACHMENT_BYTES) {
        return res.status(413).json({ error: 'The attachment is over 3 MB. Send a smaller file.' });
      }
      attachments.push({ filename: attachment.filename.replace(/[\\/\r\n"]/g, '_'), content });
    }

    const result = await sendApplicantMessageEmail({ to: app.applicant.email, subject, message, attachments });
    const adminUsername = (req.session as any)?.username || 'admin';

    if (!result.success) {
      authLogger.warn({ action: 'applicant_email_failed', admin: adminUsername, applicationId: app.id, error: result.error }, 'Admin applicant email failed');
      return res.status(502).json({ error: `The email did not send: ${result.error || 'Unknown email error'}` });
    }

    authLogger.info({ action: 'applicant_email_sent', admin: adminUsername, applicationId: app.id, attachments: attachments.map((a) => a.filename) }, 'Admin emailed applicant');
    const payload = { message: `Email sent to ${app.applicant.email}.`, lastEmailedAt: new Date().toISOString() };
    res.json({ ok: true, ...payload, data: payload });
  } catch (e) { next(e); }
});

export default r;
