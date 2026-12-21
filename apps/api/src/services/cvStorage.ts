// Where an application's CV lives: S3 in production, or local disk when S3
// isn't configured (dev, or ALLOW_LOCAL_CV_UPLOADS). Shared by the CV routes
// (src/routes/applications.ts) and the CV assessor (src/services/cvAssessment.ts).
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'stream';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { env } from '../env';
import { getS3Client } from './s3';

export const LOCAL_CV_PREFIX = 'cv/local/';
export const LOCAL_CV_ROOT = path.resolve(env.localCvUploadRoot);
export const MAX_CV_BYTES = 10 * 1024 * 1024;

export function isLocalCvKey(key: string) {
  return key.startsWith(LOCAL_CV_PREFIX);
}

export function resolveLocalCvPath(key: string) {
  if (!isLocalCvKey(key)) {
    throw new Error('Not a local CV key');
  }

  const relativePath = key.slice(LOCAL_CV_PREFIX.length);
  const absolutePath = path.resolve(LOCAL_CV_ROOT, relativePath);
  if (!absolutePath.startsWith(LOCAL_CV_ROOT + path.sep)) {
    throw new Error('Invalid local CV path');
  }
  return absolutePath;
}

/** The CV's bytes, wherever it is stored. Throws when it can't be found. */
export async function readStoredCv(key: string): Promise<Buffer> {
  if (isLocalCvKey(key)) {
    return fs.readFile(resolveLocalCvPath(key));
  }
  if (!key.startsWith('cv/')) throw new Error('Not a CV key');
  const response = await getS3Client().send(new GetObjectCommand({ Bucket: env.s3Bucket, Key: key }));
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of response.Body as Readable) {
    total += chunk.length;
    if (total > MAX_CV_BYTES) throw new Error('CV exceeds maximum size');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
