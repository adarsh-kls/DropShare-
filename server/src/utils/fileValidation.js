import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { TextDecoder } from 'node:util';
import path from 'node:path';
import yauzl from 'yauzl';
import CFB from 'cfb';

export const supportedFileTypes = {
  '.jpg': { mimeType: 'image/jpeg', kind: 'image' },
  '.jpeg': { mimeType: 'image/jpeg', kind: 'image' },
  '.png': { mimeType: 'image/png', kind: 'image' },
  '.webp': { mimeType: 'image/webp', kind: 'image' },
  '.gif': { mimeType: 'image/gif', kind: 'image' },
  '.pdf': { mimeType: 'application/pdf', kind: 'document' },
  '.doc': { mimeType: 'application/msword', kind: 'document' },
  '.docx': { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind: 'document' },
  '.xls': { mimeType: 'application/vnd.ms-excel', kind: 'document' },
  '.xlsx': { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', kind: 'document' },
  '.ppt': { mimeType: 'application/vnd.ms-powerpoint', kind: 'document' },
  '.pptx': { mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', kind: 'document' },
  '.txt': { mimeType: 'text/plain', kind: 'document' },
  '.zip': { mimeType: 'application/zip', alternateMimeTypes: ['application/x-zip-compressed'], kind: 'archive' },
};

const officeEntryByExtension = {
  '.docx': 'word/document.xml',
  '.xlsx': 'xl/workbook.xml',
  '.pptx': 'ppt/presentation.xml',
};

function invalidFile(message = 'The file type or contents are not supported.') {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

export function sanitizeOriginalName(value) {
  const baseName = path.posix.basename(String(value ?? '').replaceAll('\\', '/'));
  const safeName = baseName
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[\\/]/g, '_')
    .trim()
    .slice(0, 180);
  return safeName && safeName !== '.' && safeName !== '..' ? safeName : 'download';
}

export function safeContentDisposition(name, disposition = 'attachment') {
  const safeName = sanitizeOriginalName(name);
  const fallbackName = safeName.replace(/[^\x20-\x7e]|["\\;]/g, '_');
  const encodedName = encodeURIComponent(safeName).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${disposition}; filename="${fallbackName}"; filename*=UTF-8''${encodedName}`;
}

export function validateDeclaredType(file) {
  const extension = path.extname(sanitizeOriginalName(file.originalname)).toLowerCase();
  const expected = supportedFileTypes[extension];
  const allowedMimes = expected ? [expected.mimeType, ...(expected.alternateMimeTypes ?? [])] : [];
  if (!expected || (!allowedMimes.includes(file.mimetype) && file.mimetype !== 'application/octet-stream')) {
    throw invalidFile('This file extension and media type are not supported.');
  }
  return { extension, ...expected };
}

async function readHeader(filePath, length = 16) {
  const handle = await open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function startsWith(buffer, bytes) {
  return buffer.length >= bytes.length && buffer.subarray(0, bytes.length).equals(Buffer.from(bytes));
}

async function validateText(filePath) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    for await (const chunk of createReadStream(filePath)) {
      if (chunk.includes(0)) return false;
      decoder.decode(chunk, { stream: true });
    }
    decoder.decode();
    return true;
  } catch {
    return false;
  }
}

function validateLegacyOfficeType(filePath, extension) {
  const requiredStreams = {
    '.doc': ['worddocument'],
    '.xls': ['workbook', 'book'],
    '.ppt': ['powerpoint document'],
  }[extension];
  try {
    const compoundFile = CFB.read(filePath, { type: 'file' });
    const streamNames = new Set(compoundFile.FileIndex.map((entry) => entry.name.toLowerCase()));
    return requiredStreams.some((name) => streamNames.has(name));
  } catch {
    return false;
  }
}

function inspectZip(filePath, extension) {
  const expectedEntry = officeEntryByExtension[extension];
  return new Promise((resolve, reject) => {
    yauzl.open(filePath, { lazyEntries: true, autoClose: true, strictFileNames: true }, (error, zipFile) => {
      if (error || !zipFile) return reject(invalidFile('The ZIP-based file is invalid.'));

      let entryCount = 0;
      let hasExpectedEntry = false;
      let hasContentTypes = false;
      zipFile.on('error', () => reject(invalidFile('The ZIP-based file is invalid.')));
      zipFile.on('entry', (entry) => {
        entryCount += 1;
        if (entryCount > 10_000) {
          zipFile.close();
          reject(invalidFile('The archive contains too many entries.'));
          return;
        }
        if (entry.fileName === expectedEntry) hasExpectedEntry = true;
        if (entry.fileName === '[Content_Types].xml') hasContentTypes = true;
        zipFile.readEntry();
      });
      zipFile.on('end', () => resolve({
        validZip: entryCount > 0 || extension === '.zip',
        validOffice: !expectedEntry || (hasExpectedEntry && hasContentTypes),
      }));
      zipFile.readEntry();
    });
  });
}

export async function validateFileContents(file, declared = validateDeclaredType(file)) {
  const header = await readHeader(file.path);
  const extension = declared.extension;
  const executableSignatures = [
    [0x4d, 0x5a],
    [0x7f, 0x45, 0x4c, 0x46],
    [0xfe, 0xed, 0xfa, 0xce],
    [0xce, 0xfa, 0xed, 0xfe],
    [0xfe, 0xed, 0xfa, 0xcf],
    [0xcf, 0xfa, 0xed, 0xfe],
    [0xca, 0xfe, 0xba, 0xbe],
  ];
  if (executableSignatures.some((signature) => startsWith(header, signature)) || header.subarray(0, 2).toString('ascii') === '#!') {
    throw invalidFile('Executable files are not supported.');
  }
  let valid = false;

  if (['.jpg', '.jpeg'].includes(extension)) valid = startsWith(header, [0xff, 0xd8, 0xff]);
  else if (extension === '.png') valid = startsWith(header, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  else if (extension === '.webp') valid = header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP';
  else if (extension === '.gif') valid = ['GIF87a', 'GIF89a'].includes(header.toString('ascii', 0, 6));
  else if (extension === '.pdf') valid = header.toString('ascii', 0, 5) === '%PDF-';
  else if (['.doc', '.xls', '.ppt'].includes(extension)) {
    valid = startsWith(header, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) && validateLegacyOfficeType(file.path, extension);
  }
  else if (extension === '.txt') valid = await validateText(file.path);
  else if (['.zip', '.docx', '.xlsx', '.pptx'].includes(extension)) {
    const zipSignature = startsWith(header, [0x50, 0x4b, 0x03, 0x04]) || startsWith(header, [0x50, 0x4b, 0x05, 0x06]) || startsWith(header, [0x50, 0x4b, 0x07, 0x08]);
    if (zipSignature) {
      const archive = await inspectZip(file.path, extension);
      valid = archive.validZip && archive.validOffice;
    }
  }

  if (!valid) throw invalidFile('The file contents do not match the declared file type.');
  return { ...declared, originalName: sanitizeOriginalName(file.originalname) };
}

export function isPreviewableImage(mimeType) {
  return ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mimeType);
}
