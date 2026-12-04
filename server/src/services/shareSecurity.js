import { createHmac, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import bcrypt from 'bcrypt';
import { config } from '../config/env.js';

function httpError(statusCode, message, code) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (code) error.publicCode = code;
  return error;
}

function getSecret() {
  if (!config.shareAccessTokenSecret || config.shareAccessTokenSecret.length < 32) {
    throw httpError(503, 'Share access is not configured.');
  }
  return config.shareAccessTokenSecret;
}

export function assertShareAccessConfigured() {
  getSecret();
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < config.passwordMinLength || password.length > 128) {
    throw httpError(400, `Password must be ${config.passwordMinLength} to 128 characters.`);
  }
}

export async function hashPassword(password) {
  validatePassword(password);
  const digest = createHash('sha256').update(password, 'utf8').digest('hex');
  return { hash: await bcrypt.hash(digest, 12), scheme: 'bcrypt-sha256-v1' };
}

export async function verifyPassword(password, passwordHash, scheme) {
  if (typeof password !== 'string' || password.length > 128 || !passwordHash) return false;
  const value = scheme === 'bcrypt-sha256-v1'
    ? createHash('sha256').update(password, 'utf8').digest('hex')
    : password;
  return bcrypt.compare(value, passwordHash);
}

export function createDeletionToken() {
  const token = `dk_${randomBytes(32).toString('base64url')}`;
  return { token, hash: hashDeletionToken(token) };
}

export function hashDeletionToken(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function verifyDeletionToken(token, tokenHash) {
  if (typeof token !== 'string' || !/^dk_[A-Za-z0-9_-]{40,50}$/.test(token) || !tokenHash) return false;
  const actual = Buffer.from(hashDeletionToken(token), 'hex');
  const expected = Buffer.from(tokenHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function createShareAccessToken(shareId) {
  const issuedAt = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({ sub: String(shareId), iat: issuedAt, exp: issuedAt + config.shareAccessTokenTtlSeconds })).toString('base64url');
  const signature = createHmac('sha256', getSecret()).update(payload).digest('base64url');
  return { token: `${payload}.${signature}`, expiresIn: config.shareAccessTokenTtlSeconds };
}

export function verifyShareAccessToken(token) {
  if (typeof token !== 'string' || token.length > 2048) return null;
  const [payload, signature, ...extra] = token.split('.');
  if (!payload || !signature || extra.length) return null;
  let expected;
  try {
    expected = createHmac('sha256', getSecret()).update(payload).digest();
  } catch {
    return null;
  }
  let actual;
  try { actual = Buffer.from(signature, 'base64url'); } catch { return null; }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof claims.sub !== 'string' || !Number.isInteger(claims.exp) || claims.exp <= Math.floor(Date.now() / 1000)) return null;
    return claims;
  } catch {
    return null;
  }
}

export function auditSecurityEvent(event, fields = {}) {
  console.info(JSON.stringify({ event, at: new Date().toISOString(), ...fields }));
}

export function authError(message = 'A valid share access token is required.') {
  return httpError(401, message, 'SHARE_ACCESS_REQUIRED');
}
