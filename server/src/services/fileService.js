import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import Share from '../models/Share.js';
import { config } from '../config/env.js';
import { normalizeCodeword } from '../utils/codewordValidator.js';
import { isPreviewableImage, sanitizeOriginalName, validateFileContents } from '../utils/fileValidation.js';
import { getS3Bucket } from '../config/s3.js';
import { createPrivateDownloadUrl, deletePrivateObjects, putPrivateObject } from './storageService.js';
import { enqueueShareCleanup } from './cleanupService.js';

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function checksumFile(filePath) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

async function prepareFiles(files) {
  if (!Array.isArray(files) || files.length === 0) return [];
  if (files.length > config.maxFilesPerRequest) throw httpError(400, 'Too many files were included in this upload.');

  const requestSize = files.reduce((total, file) => total + file.size, 0);
  if (requestSize > config.maxShareSizeBytes) throw httpError(413, 'The upload exceeds the configured total share size limit.');
  const prepared = [];
  for (const file of files) {
    if (file.size > config.maxFileSizeBytes) throw httpError(413, 'Each file must be within the configured file size limit.');
    const detected = await validateFileContents(file);
    prepared.push({ file, detected, checksum: await checksumFile(file.path) });
  }
  return prepared;
}

async function storePreparedFiles(shareId, prepared) {
  if (prepared.length === 0) return [];
  getS3Bucket();

  const results = await Promise.allSettled(prepared.map(async ({ file, detected, checksum }) => {
    const storageKey = `shares/${shareId}/${randomUUID()}`;
    await putPrivateObject({
      storageKey,
      filePath: file.path,
      size: file.size,
      mimeType: detected.mimeType,
      checksum,
    });
    return {
      fileId: randomUUID(),
      originalName: sanitizeOriginalName(file.originalname),
      storageKey,
      mimeType: detected.mimeType,
      detectedMimeType: detected.mimeType,
      size: file.size,
      checksum,
      uploadedAt: new Date(),
    };
  }));

  const storedFiles = results.filter((result) => result.status === 'fulfilled').map((result) => result.value);
  const failedUpload = results.find((result) => result.status === 'rejected');
  if (failedUpload) {
    console.error('Private S3 upload failed.', {
      errorName: failedUpload.reason?.name ?? 'StorageError',
      errorCode: failedUpload.reason?.code ?? failedUpload.reason?.Code,
      httpStatusCode: failedUpload.reason?.$metadata?.httpStatusCode,
      errorMessage: typeof failedUpload.reason?.message === 'string'
        ? failedUpload.reason.message.slice(0, 300)
        : undefined,
    });
    await deletePrivateObjects(storedFiles.map((file) => file.storageKey));
    const error = httpError(502, 'Could not store the uploaded files. Please try again.');
    error.cause = failedUpload.reason;
    throw error;
  }
  return storedFiles;
}

async function cleanupAfterPersistenceFailure(files, error) {
  if (files.length > 0) await deletePrivateObjects(files.map((file) => file.storageKey));
  if (error.name === 'VersionError') throw httpError(409, 'This share changed during upload. Please retry the upload.');
  throw error;
}

export function getPublicFiles(files = []) {
  return files.map(({ fileId, originalName, mimeType, size, uploadedAt }) => ({
    fileId,
    originalName,
    mimeType,
    size,
    uploadedAt,
    isImage: isPreviewableImage(mimeType),
  }));
}

export async function createShareWithFiles(share, files) {
  const prepared = await prepareFiles(files);
  if (prepared.length > config.maxFilesPerShare) throw httpError(413, 'The share exceeds the configured file count limit.');
  const existingSize = share.files.reduce((total, file) => total + file.size, 0);
  if (existingSize + prepared.reduce((total, file) => total + file.file.size, 0) > config.maxShareSizeBytes) {
    throw httpError(413, 'The upload exceeds the configured total share size limit.');
  }

  const storedFiles = await storePreparedFiles(share._id, prepared);
  if (!share.isActive || share.expiresAt <= new Date()) {
    await deletePrivateObjects(storedFiles.map((file) => file.storageKey));
    throw httpError(410, 'This share has expired.');
  }
  share.files.push(...storedFiles);
  try {
    await share.save();
  } catch (error) {
    await cleanupAfterPersistenceFailure(storedFiles, error);
  }
  return share;
}

async function findActiveShare(codewordValue) {
  const codeword = normalizeCodeword(codewordValue);
  const share = await Share.findOne({ codeword, isActive: true });
  if (!share) {
    const existing = await Share.findOne({ codeword });
    if (existing) throw httpError(410, existing.expiresAt <= new Date() ? 'This share has expired.' : 'This share is no longer active.');
    throw httpError(404, 'No share was found for that codeword.');
  }
  if (share.expiresAt <= new Date()) {
    await enqueueShareCleanup(share._id, { expired: true });
    throw httpError(410, 'This share has expired.');
  }
  return share;
}

export async function addFilesToShare(codewordValue, files) {
  if (!Array.isArray(files) || files.length === 0) throw httpError(400, 'Choose at least one file to upload.');
  const share = await findActiveShare(codewordValue);
  const prepared = await prepareFiles(files);
  if (share.files.length + prepared.length > config.maxFilesPerShare) {
    throw httpError(413, 'The share exceeds the configured file count limit.');
  }
  const existingSize = share.files.reduce((total, file) => total + file.size, 0);
  const incomingSize = prepared.reduce((total, file) => total + file.file.size, 0);
  if (existingSize + incomingSize > config.maxShareSizeBytes) {
    throw httpError(413, 'The upload would exceed the configured total share size limit.');
  }

  const storedFiles = await storePreparedFiles(share._id, prepared);
  if (!share.isActive || share.expiresAt <= new Date()) {
    await deletePrivateObjects(storedFiles.map((file) => file.storageKey));
    throw httpError(410, 'This share has expired.');
  }
  share.files.push(...storedFiles);
  try {
    await share.save();
  } catch (error) {
    await cleanupAfterPersistenceFailure(storedFiles, error);
  }
  return getPublicFiles(storedFiles);
}

export async function getFileDownload(codewordValue, fileId, { preview = false } = {}) {
  if (typeof fileId !== 'string' || !/^[0-9a-f-]{36}$/i.test(fileId)) throw httpError(400, 'The file ID is invalid.');
  const share = await findActiveShare(codewordValue);
  const file = share.files.find((item) => item.fileId === fileId);
  if (!file) throw httpError(404, 'No file was found for this share.');
  if (preview && !isPreviewableImage(file.mimeType)) throw httpError(400, 'Only validated image files can be previewed.');
  const expiresIn = Math.min(120, Math.floor((share.expiresAt.getTime() - Date.now()) / 1000));
  if (expiresIn < 1) {
    await enqueueShareCleanup(share._id, { expired: true });
    throw httpError(410, 'This share has expired.');
  }

  try {
    const downloadUrl = await createPrivateDownloadUrl({
        storageKey: file.storageKey,
        filename: sanitizeOriginalName(file.originalName),
        mimeType: file.mimeType,
        inline: preview,
        expiresIn,
      });
    if (!preview) {
      const counted = await Share.findOneAndUpdate({
        _id: share._id,
        isActive: true,
        expiresAt: { $gt: new Date() },
        $or: [{ maxDownloads: { $exists: false } }, { $expr: { $lt: ['$downloadCount', '$maxDownloads'] } }],
      }, { $inc: { downloadCount: 1 } }, { new: true });
      if (!counted) {
        const error = httpError(410, 'This share is no longer available for downloads.');
        throw error;
      }
      if (counted.maxDownloads && counted.downloadCount >= counted.maxDownloads) {
        console.info(JSON.stringify({ event: 'share.download_limit.exhausted', shareId: String(share._id), at: new Date().toISOString() }));
      }
    }
    return {
      downloadUrl,
      expiresIn,
      file: {
        fileId: file.fileId,
        originalName: file.originalName,
        mimeType: file.mimeType,
        size: file.size,
      },
    };
  } catch (error) {
    if (error.statusCode) throw error;
    const storageError = httpError(502, 'Could not prepare this file for download. Please try again.');
    storageError.cause = error;
    throw storageError;
  }
}

export async function getFilesForArchive(codewordValue) {
  const share = await findActiveShare(codewordValue);
  if (share.files.length > 0) getS3Bucket();
  return share.files.map((file) => ({
    storageKey: file.storageKey,
    originalName: sanitizeOriginalName(file.originalName),
  }));
}

export async function countShareDownload(codewordValue) {
  const share = await findActiveShare(codewordValue);
  const counted = await Share.findOneAndUpdate({
    _id: share._id,
    isActive: true,
    expiresAt: { $gt: new Date() },
    $or: [{ maxDownloads: { $exists: false } }, { $expr: { $lt: ['$downloadCount', '$maxDownloads'] } }],
  }, { $inc: { downloadCount: 1 } }, { new: true });
  if (!counted) throw httpError(410, 'This share is no longer available for downloads.');
  if (counted.maxDownloads && counted.downloadCount >= counted.maxDownloads) {
    console.info(JSON.stringify({ event: 'share.download_limit.exhausted', shareId: String(share._id), at: new Date().toISOString() }));
  }
  return true;
}
