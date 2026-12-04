import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { mkdir, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config/env.js';
import { validateDeclaredType } from '../utils/fileValidation.js';

const uploadDirectory = path.join(os.tmpdir(), 'dropkey-uploads');

const storage = multer.diskStorage({
  destination: async (_req, _file, callback) => {
    try {
      await mkdir(uploadDirectory, { recursive: true });
      callback(null, uploadDirectory);
    } catch (error) {
      callback(error);
    }
  },
  filename: (_req, _file, callback) => callback(null, randomUUID()),
});

export const uploadFiles = multer({
  storage,
  limits: {
    files: config.maxFilesPerRequest,
    fileSize: config.maxFileSizeBytes,
    fields: 7,
    fieldSize: 110_000,
    parts: config.maxFilesPerRequest + 7,
  },
  fileFilter: (_req, file, callback) => {
    try {
      validateDeclaredType(file);
      callback(null, true);
    } catch (error) {
      callback(error);
    }
  },
}).array('files', config.maxFilesPerRequest);

export async function cleanupTemporaryUploads(files = []) {
  await Promise.all(files.map(async ({ path: filePath }) => {
    if (!filePath) return;
    try {
      await unlink(filePath);
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('Unable to remove a temporary upload file.');
    }
  }));
}
