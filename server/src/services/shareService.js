import Share from '../models/Share.js';
import { normalizeCodeword } from '../utils/codewordValidator.js';
import { createShareWithFiles, getPublicFiles } from './fileService.js';
import { hashPassword, createDeletionToken, verifyPassword, createShareAccessToken, auditSecurityEvent, hashDeletionToken, verifyDeletionToken, assertShareAccessConfigured } from './shareSecurity.js';
import { cleanupShare, enqueueShareCleanup } from './cleanupService.js';

const allowedExpirationHours = new Set([1, 6, 24, 168]);

function badRequest(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function validateContent(input, allowFiles = false) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw badRequest('Add text or at least one link to share.');
  }
  if (Object.keys(input).some((key) => !['text', 'links'].includes(key))) {
    throw badRequest('This version supports text and links only.');
  }

  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (text.length > 100_000) throw badRequest('Text must be 100,000 characters or fewer.');

  const links = input.links === undefined ? [] : input.links;
  if (!Array.isArray(links) || links.length > 20) {
    throw badRequest('Add up to 20 valid links.');
  }

  const cleanLinks = links.map((link) => {
    if (typeof link !== 'string' || link.length > 2048) throw badRequest('Each link must be a valid HTTP or HTTPS URL.');
    try {
      const url = new URL(link.trim());
      if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) throw new Error();
      return url.toString();
    } catch {
      throw badRequest('Each link must be a valid HTTP or HTTPS URL.');
    }
  });

  if (!text && cleanLinks.length === 0 && !allowFiles) throw badRequest('Add text, a link, or at least one file to share.');
  return { text, links: cleanLinks };
}

function getPublicShare(share) {
  return {
    codeword: share.codeword,
    content: { text: share.content?.text ?? '', links: share.content?.links ?? [] },
    expiresAt: share.expiresAt,
    createdAt: share.createdAt,
    files: getPublicFiles(share.files),
    isPasswordProtected: share.isPasswordProtected,
    isOneTime: share.isOneTime,
    maxDownloads: share.maxDownloads ?? null,
    downloadCount: share.downloadCount ?? 0,
  };
}

export async function createShare(input, files = []) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw badRequest('Share details are required.');
  if (Object.keys(input).some((key) => !['codeword', 'content', 'expirationHours', 'password', 'isOneTime', 'maxDownloads'].includes(key))) {
    throw badRequest('The request contains unsupported share details.');
  }

  const codeword = normalizeCodeword(input.codeword);
  const content = validateContent(input.content, files.length > 0);
  const expirationHours = input.expirationHours;
  if (!Number.isInteger(expirationHours) || !allowedExpirationHours.has(expirationHours)) {
    throw badRequest('Choose an expiration of 1, 6, 24, or 168 hours.');
  }
  if (input.isOneTime !== undefined && typeof input.isOneTime !== 'boolean') throw badRequest('One-time retrieval must be enabled or disabled.');
  let maxDownloads;
  if (input.maxDownloads !== undefined && input.maxDownloads !== null && input.maxDownloads !== '') {
    maxDownloads = Number(input.maxDownloads);
    if (!Number.isSafeInteger(maxDownloads) || maxDownloads < 1 || maxDownloads > 10000) throw badRequest('Download limit must be between 1 and 10,000.');
  }
  const passwordCredential = input.password === undefined || input.password === '' ? undefined : await hashPassword(input.password);
  if (passwordCredential || input.isOneTime) assertShareAccessConfigured();
  const deletion = createDeletionToken();

  const now = new Date();
  // Expired records no longer reserve their codeword. The unique index still
  // decides which request wins if two people create the same codeword together.
  await Share.updateMany(
    { codeword, isActive: true, expiresAt: { $lte: now } },
    { $set: { isActive: false, cleanupPending: true, lifecycleStatus: 'expired', cleanupStatus: 'pending', expiredAt: now, cleanupNextAttemptAt: now } },
  );

  try {
    const shareDocument = new Share({
      codeword,
      content,
      expiresAt: new Date(now.getTime() + expirationHours * 60 * 60 * 1000),
      isActive: true,
      ...(passwordCredential ? { passwordHash: passwordCredential.hash, passwordHashScheme: passwordCredential.scheme, isPasswordProtected: true } : {}),
      deletionTokenHash: deletion.hash,
      isOneTime: input.isOneTime ?? false,
      ...(maxDownloads ? { maxDownloads } : {}),
    });
    const share = files.length > 0 ? await createShareWithFiles(shareDocument, files) : await shareDocument.save();
    return {
      codeword: share.codeword,
      expiresAt: share.expiresAt,
      files: getPublicFiles(share.files),
      contentTypes: [ ...(content.text ? ['text'] : []), ...(content.links.length ? ['links'] : []), ...(share.files.length ? ['files'] : []) ],
      deletionToken: deletion.token,
      isPasswordProtected: Boolean(passwordCredential),
      isOneTime: share.isOneTime,
      maxDownloads: share.maxDownloads ?? null,
    };
  } catch (error) {
    if (error.code === 11000) {
      const duplicate = new Error('This codeword is already in use. Please choose another.');
      duplicate.statusCode = 409;
      throw duplicate;
    }
    if (error.name === 'ValidationError') throw badRequest('The share details are invalid.');
    throw error;
  }
}

export async function retrieveShare(value, { share: requestShare, authorized = false } = {}) {
  const codeword = normalizeCodeword(value);
  const now = new Date();
  const share = requestShare ?? await Share.findOne({ codeword, isActive: true });

  if (share && share.expiresAt <= now) {
    await enqueueShareCleanup(share._id, { expired: true });
    const error = new Error('This share has expired.');
    error.statusCode = 410;
    throw error;
  }

  if (!share) {
    const inactiveShare = await Share.findOne({ codeword }).sort({ updatedAt: -1 });
    if (inactiveShare) {
      const error = new Error(inactiveShare.expiresAt <= now ? 'This share has expired.' : 'This share is no longer active.');
      error.statusCode = 410;
      throw error;
    }
    const error = new Error('No share was found for that codeword.');
    error.statusCode = 404;
    throw error;
  }

  if (share.isPasswordProtected && !authorized) {
    const error = new Error('Enter the share password to continue.');
    error.statusCode = 401;
    error.publicCode = 'PASSWORD_REQUIRED';
    throw error;
  }

  let retrieved = share;
  if (share.isOneTime) {
    retrieved = await Share.findOneAndUpdate({ _id: share._id, isActive: true, expiresAt: { $gt: now }, retrievalCount: 0 }, { $inc: { retrievalCount: 1 } }, { new: true });
    if (!retrieved) {
      const error = new Error('This one-time share has already been retrieved.');
      error.statusCode = 410;
      throw error;
    }
  }

  const data = getPublicShare(retrieved);
  if (retrieved.isOneTime && !authorized) {
    const access = createShareAccessToken(retrieved._id);
    data.accessToken = access.token;
    data.accessTokenExpiresIn = access.expiresIn;
  }
  return data;
}

export async function verifySharePassword(value, password) {
  const codeword = normalizeCodeword(value);
  const share = await Share.findOne({ codeword, isActive: true }).select('+passwordHash +passwordHashScheme');
  if (!share || share.expiresAt <= new Date()) {
    if (share?.isActive) await enqueueShareCleanup(share._id, { expired: true });
    auditSecurityEvent('share.password.failure');
    const error = new Error('The codeword or password is incorrect.');
    error.statusCode = 401;
    throw error;
  }
  if (!share.isPasswordProtected || !await verifyPassword(password, share.passwordHash, share.passwordHashScheme)) {
    auditSecurityEvent('share.password.failure');
    const error = new Error('The codeword or password is incorrect.');
    error.statusCode = 401;
    throw error;
  }
  auditSecurityEvent('share.password.success');
  const access = createShareAccessToken(share._id);
  return { accessToken: access.token, expiresIn: access.expiresIn, codeword: share.codeword };
}

export async function deleteShare(value, token) {
  const codeword = normalizeCodeword(value);
  if (typeof token !== 'string') {
    auditSecurityEvent('share.deletion.invalid');
    const error = new Error('The codeword or deletion token is invalid.');
    error.statusCode = 401;
    throw error;
  }
  const tokenHash = hashDeletionToken(token);
  let share = await Share.findOne({ codeword, deletionTokenHash: tokenHash }).select('+deletionTokenHash');
  if (!share || !verifyDeletionToken(token, share.deletionTokenHash)) {
    auditSecurityEvent('share.deletion.invalid');
    const error = new Error('The codeword or deletion token is invalid.');
    error.statusCode = 401;
    throw error;
  }
  if (share.isActive) {
    share = await enqueueShareCleanup(share._id);
    if (share) share = await Share.findById(share._id).select('+deletionTokenHash');
    if (!share) {
      const error = new Error('This share is no longer active.');
      error.statusCode = 410;
      throw error;
    }
  } else if (!share.cleanupPending) {
    const error = new Error('This share is no longer active.');
    error.statusCode = 410;
    throw error;
  } else if (share.cleanupStatus === 'failed') {
    await Share.updateOne({ _id: share._id, cleanupPending: true }, { $set: { cleanupStatus: 'pending', cleanupNextAttemptAt: new Date(), cleanupAttempts: 0 } });
    share.cleanupStatus = 'pending';
  }

  await cleanupShare(share._id);
  const result = await Share.findById(share._id).select('cleanupStatus');
  if (result?.cleanupStatus !== 'completed') {
    const error = new Error('The share is inaccessible, and file cleanup is queued for retry.');
    error.statusCode = 503;
    throw error;
  }
  auditSecurityEvent('share.deletion.success');
  return { deleted: true };
}
