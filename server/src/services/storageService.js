import { createReadStream } from 'node:fs';
import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getS3Bucket, s3Client } from '../config/s3.js';
import { safeContentDisposition } from '../utils/fileValidation.js';

export async function putPrivateObject({ storageKey, filePath, size, mimeType, checksum }) {
  const bucket = getS3Bucket();
  const body = createReadStream(filePath);
  let streamError;
  // The SDK can reject before it starts consuming Body (for example, on missing
  // credentials). Keep any late filesystem error handled during stream teardown.
  body.on('error', (error) => { streamError = error; });
  try {
    await s3Client.send(new PutObjectCommand({
      Bucket: bucket,
      Key: storageKey,
      Body: body,
      ContentLength: size,
      ContentType: mimeType,
      ChecksumSHA256: Buffer.from(checksum, 'hex').toString('base64'),
      ServerSideEncryption: 'AES256',
    }));
    if (streamError) throw streamError;
  } finally {
    if (!body.destroyed) body.destroy();
    if (!body.closed) await new Promise((resolve) => body.once('close', resolve));
  }
}

export async function deletePrivateObject(storageKey) {
  await s3Client.send(new DeleteObjectCommand({ Bucket: getS3Bucket(), Key: storageKey }));
}

export async function deletePrivateObjectsDetailed(storageKeys) {
  const results = await Promise.allSettled(storageKeys.map(deletePrivateObject));
  const credentialsUnavailable = results.some((result) => result.status === 'rejected'
    && (result.reason?.name === 'CredentialsProviderError' || result.reason?.statusCode === 503));
  results.forEach((result, index) => {
    if (result.status === 'rejected'
      && result.reason?.name !== 'CredentialsProviderError'
      && result.reason?.statusCode !== 503) {
      console.error('Unable to clean up an uploaded S3 object.', {
        storageKey: storageKeys[index],
        errorName: result.reason?.name ?? 'StorageError',
      });
    }
  });
  return {
    success: results.every((result) => result.status === 'fulfilled'),
    credentialsUnavailable,
    errorName: credentialsUnavailable ? 'CredentialsProviderError' : undefined,
  };
}

export async function deletePrivateObjects(storageKeys) {
  const result = await deletePrivateObjectsDetailed(storageKeys);
  if (result.credentialsUnavailable) {
    console.error(JSON.stringify({ event: 's3.credentials.unavailable', operation: 'delete', at: new Date().toISOString() }));
  }
  return result.success;
}

export async function* iteratePrivateObjects() {
  let ContinuationToken;
  do {
    const page = await s3Client.send(new ListObjectsV2Command({ Bucket: getS3Bucket(), Prefix: 'shares/', ContinuationToken }));
    for (const object of page.Contents ?? []) yield object;
    ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (ContinuationToken);
}

export async function createPrivateDownloadUrl({ storageKey, filename, mimeType, inline = false, expiresIn = 120 }) {
  return getSignedUrl(s3Client, new GetObjectCommand({
    Bucket: getS3Bucket(),
    Key: storageKey,
    ResponseContentType: mimeType,
    ResponseContentDisposition: safeContentDisposition(filename, inline ? 'inline' : 'attachment'),
    ResponseCacheControl: 'private, no-store',
  }), { expiresIn });
}

export async function getPrivateObjectStream(storageKey) {
  const response = await s3Client.send(new GetObjectCommand({ Bucket: getS3Bucket(), Key: storageKey }));
  return response.Body;
}
