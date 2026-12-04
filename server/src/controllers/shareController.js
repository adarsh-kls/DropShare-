import { createShare as saveShare, retrieveShare as loadShare, verifySharePassword, deleteShare as removeShare } from '../services/shareService.js';
import { addFilesToShare, getFileDownload, getFilesForArchive, countShareDownload } from '../services/fileService.js';
import { getPrivateObjectStream } from '../services/storageService.js';
import { cleanupTemporaryUploads } from '../middleware/fileUpload.js';
import archiver from 'archiver';
import { safeContentDisposition, sanitizeOriginalName } from '../utils/fileValidation.js';
import { createShareAccessToken } from '../services/shareSecurity.js';

function parseCreatePayload(req) {
  if (!req.is('multipart/form-data')) return req.body;
  if (Object.keys(req.body).some((key) => !['codeword', 'text', 'links', 'expirationHours', 'password', 'isOneTime', 'maxDownloads'].includes(key))) {
    const error = new Error('The request contains unsupported share details.');
    error.statusCode = 400;
    throw error;
  }
  let links;
  try {
    links = JSON.parse(req.body.links || '[]');
  } catch {
    const error = new Error('Links must be supplied as a valid JSON array.');
    error.statusCode = 400;
    throw error;
  }
  return {
    codeword: req.body.codeword,
    content: { text: req.body.text ?? '', links },
    expirationHours: Number(req.body.expirationHours),
    password: req.body.password || undefined,
    isOneTime: req.body.isOneTime === 'true',
    maxDownloads: req.body.maxDownloads || undefined,
  };
}

export async function createShare(req, res, next) {
  try {
    const data = await saveShare(parseCreatePayload(req), req.files ?? []);
    res.status(201).json({ success: true, message: 'Share created successfully', data });
  } catch (error) {
    next(error);
  } finally {
    await cleanupTemporaryUploads(req.files);
  }
}

export async function retrieveShare(req, res, next) {
  try {
    const data = await loadShare(req.params.codeword, { share: req.share, authorized: req.shareAuthorized });
    res.status(200).json({ success: true, message: 'Share retrieved successfully', data });
  } catch (error) {
    next(error);
  }
}

export async function verifyShareAccess(req, res, next) {
  try {
    const access = await verifySharePassword(req.params.codeword, req.body?.password);
    res.status(200).json({ success: true, message: 'Share access verified', data: access });
  } catch (error) { next(error); }
}

export async function deleteShare(req, res, next) {
  try {
    const data = await removeShare(req.params.codeword, req.get('X-Deletion-Token'));
    res.status(200).json({ success: true, message: 'Share deleted successfully', data });
  } catch (error) { next(error); }
}

export async function uploadShareFiles(req, res, next) {
  try {
    const files = await addFilesToShare(req.params.codeword, req.files ?? []);
    res.status(201).json({ success: true, message: 'Files uploaded successfully', data: { files } });
  } catch (error) {
    next(error);
  } finally {
    await cleanupTemporaryUploads(req.files);
  }
}

export async function getFileDownloadUrl(req, res, next) {
  try {
    const data = await getFileDownload(req.params.codeword, req.params.fileId);
    res.status(200).json({ success: true, message: 'Download is ready', data });
  } catch (error) {
    next(error);
  }
}

export async function getImagePreviewUrl(req, res, next) {
  try {
    const data = await getFileDownload(req.params.codeword, req.params.fileId, { preview: true });
    res.status(200).json({ success: true, message: 'Image preview is ready', data });
  } catch (error) {
    next(error);
  }
}

export async function downloadAllFiles(req, res, next) {
  let archive;
  const objectStreams = [];
  try {
    const files = await getFilesForArchive(req.params.codeword);
    if (files.length === 0) {
      const error = new Error('This share has no files to download.');
      error.statusCode = 404;
      throw error;
    }

    for (const file of files) objectStreams.push({ file, body: await getPrivateObjectStream(file.storageKey) });
    await countShareDownload(req.params.codeword);

    archive = archiver('zip', { zlib: { level: 5 } });
    archive.on('error', (error) => {
      console.error('Unable to stream a share archive.', { errorName: error.name ?? 'ArchiveError' });
      if (res.headersSent) res.destroy();
      else {
        const archiveError = new Error('Could not prepare the archive download.');
        archiveError.statusCode = 502;
        next(archiveError);
      }
    });

    res.status(200);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', safeContentDisposition('dropshare-share.zip'));
    res.setHeader('Cache-Control', 'private, no-store');
    archive.pipe(res);

    const usedNames = new Map();
    for (const { file, body } of objectStreams) {
      const safeName = sanitizeOriginalName(file.originalName);
      const occurrence = (usedNames.get(safeName.toLowerCase()) ?? 0) + 1;
      usedNames.set(safeName.toLowerCase(), occurrence);
      const dot = safeName.lastIndexOf('.');
      const entryName = occurrence === 1
        ? safeName
        : `${dot > 0 ? safeName.slice(0, dot) : safeName} (${occurrence})${dot > 0 ? safeName.slice(dot) : ''}`;
      body.on('error', (error) => archive.emit('error', error));
      archive.append(body, { name: entryName });
    }
    archive.finalize();
  } catch (error) {
    objectStreams.forEach(({ body }) => body.destroy?.());
    if (res.headersSent) res.destroy();
    else {
      if (error.statusCode) next(error);
      else {
        const archiveError = new Error('Could not prepare the archive download.');
        archiveError.statusCode = 502;
        next(archiveError);
      }
    }
  }
}
