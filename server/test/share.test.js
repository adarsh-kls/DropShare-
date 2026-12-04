import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import app from '../src/app.js';
import { connectDatabase, disconnectDatabase, getDatabaseStatus } from '../src/config/database.js';
import Share from '../src/models/Share.js';
import { config } from '../src/config/env.js';
import { createShareAccessToken, hashPassword, verifyPassword, verifyShareAccessToken } from '../src/services/shareSecurity.js';

config.shareAccessTokenSecret ??= 'dropkey-test-access-token-secret-at-least-32-chars';

const testPrefix = `P2${randomBytes(4).toString('hex').toUpperCase()}`;

function makeShare(overrides = {}) {
  return new Share({
    codeword: `${testPrefix}_CODE`,
    content: { text: 'A test share' },
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  });
}

async function withApi(callback) {
  const server = app.listen(0);
  try {
    const { port } = server.address();
    await callback(`http://127.0.0.1:${port}/api/shares`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

before(async () => {
  await connectDatabase();
  await Share.init();
});

beforeEach(async () => {
  if (getDatabaseStatus() !== 'connected') await connectDatabase();
});

after(async () => {
  if (getDatabaseStatus() !== 'connected') await connectDatabase();
  await Share.deleteMany({ codeword: new RegExp(`^${testPrefix}`) });
  await disconnectDatabase();
});

test('accepts valid codewords and normalizes them to uppercase', async () => {
  const share = makeShare({ codeword: ` ${testPrefix.toLowerCase()}_code ` });
  await share.validate();
  assert.equal(share.codeword, `${testPrefix}_CODE`);
});

test('rejects codewords outside length and character constraints', async () => {
  await assert.rejects(makeShare({ codeword: 'abc' }).validate(), /minimum allowed length/);
  await assert.rejects(makeShare({ codeword: `${testPrefix} with spaces` }).validate(), /Codewords may contain only/);
  await assert.rejects(makeShare({ codeword: `${testPrefix}${'A'.repeat(40)}` }).validate(), /maximum allowed length/);
});

test('requires text, a valid link, or file metadata', async () => {
  await assert.rejects(makeShare({ content: { text: '  ', links: [] } }).validate(), /A share must contain/);
  await assert.rejects(makeShare({ content: { links: ['javascript:alert(1)'] } }).validate(), /valid HTTP or HTTPS/);
  await makeShare({ content: { links: ['https://example.com/path'] } }).validate();
});

test('validates and retains file metadata without binary data', async () => {
  const uploadedAt = new Date('2026-11-17T10:00:00.000Z');
  const share = makeShare({
    content: { text: '', links: [] },
    files: [{ originalName: 'notes.txt', storageKey: 'private/object-1', mimeType: 'text/plain', size: 42, uploadedAt }],
  });
  await share.validate();
  assert.equal(share.files[0].originalName, 'notes.txt');
  assert.equal(share.files[0].size, 42);
  assert.equal(share.files[0].uploadedAt.toISOString(), uploadedAt.toISOString());
});

test('keeps password and deletion hashes out of serialized output', async () => {
  const share = makeShare({ passwordHash: 'password-hash', deletionTokenHash: 'deletion-hash' });
  await share.validate();
  const json = share.toJSON();
  const object = share.toObject();
  assert.equal('passwordHash' in json, false);
  assert.equal('deletionTokenHash' in json, false);
  assert.equal('passwordHash' in object, false);
  assert.equal('deletionTokenHash' in object, false);
});

test('stores expiration dates and timestamp fields', async () => {
  const expiration = new Date('2027-01-01T00:00:00.000Z');
  const share = makeShare({ expiresAt: expiration });
  await share.save();
  assert.equal(share.expiresAt.toISOString(), expiration.toISOString());
  assert.ok(share.createdAt instanceof Date);
  assert.ok(share.updatedAt instanceof Date);
});

test('MongoDB enforces uniqueness among active codewords and allows inactive reuse', async () => {
  const codeword = `${testPrefix}_UNIQUE`;
  const existing = makeShare({ codeword });
  await existing.save();

  const duplicate = makeShare({ codeword });
  await assert.rejects(duplicate.save(), (error) => error.code === 11000);

  existing.isActive = false;
  await existing.save();
  const replacement = makeShare({ codeword });
  await replacement.save();
  assert.equal(replacement.isActive, true);
});

test('health endpoint reports connected database state without connection details', async () => {
  assert.equal(getDatabaseStatus(), 'connected');
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/health`);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.database.status, 'connected');
    assert.equal(body.success, true);
    assert.equal(JSON.stringify(body).includes('mongodb://'), false);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('health endpoint reports disconnected database state', async () => {
  await disconnectDatabase();
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/health`);
    const body = await response.json();
    assert.equal(response.status, 503);
    assert.equal(body.database.status, 'disconnected');
    assert.equal(body.success, false);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('creates text, link, and combined shares and normalizes codewords', async () => {
  const cases = [
    { suffix: 'TEXT', content: { text: 'A text note', links: [] }, types: ['text'] },
    { suffix: 'LINK', content: { text: '', links: ['https://example.com'] }, types: ['links'] },
    { suffix: 'BOTH', content: { text: 'A note', links: ['https://example.com'] }, types: ['text', 'links'] },
  ];

  await withApi(async (url) => {
    for (const item of cases) {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ codeword: `${testPrefix.toLowerCase()}_${item.suffix.toLowerCase()}`, content: item.content, expirationHours: 24 }),
      });
      const body = await response.json();
      assert.equal(response.status, 201);
      assert.equal(body.data.codeword, `${testPrefix}_${item.suffix}`);
      assert.deepEqual(body.data.contentTypes, item.types);
      assert.equal(body.data.id, undefined);
    }
  });
});

test('rejects empty content, invalid codewords, invalid URLs, and unsupported expiry', async () => {
  await withApi(async (url) => {
    const cases = [
      { codeword: `${testPrefix}_EMPTY`, content: { text: ' ', links: [] }, expirationHours: 24 },
      { codeword: 'bad code', content: { text: 'hello' }, expirationHours: 24 },
      { codeword: `${testPrefix}_URL`, content: { links: ['javascript:alert(1)'] }, expirationHours: 24 },
      { codeword: `${testPrefix}_TIME`, content: { text: 'hello' }, expirationHours: 2 },
      { codeword: `${testPrefix}_FILE`, content: { text: 'hello', files: [{ storageKey: 'private/key' }] }, expirationHours: 24 },
    ];
    for (const payload of cases) {
      const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      assert.equal(response.status, 400);
    }
  });
});

test('rejects duplicate active codewords and reuses expired codewords', async () => {
  const codeword = `${testPrefix}_REUSE`;
  await makeShare({ codeword, expiresAt: new Date(Date.now() + 60_000) }).save();

  await withApi(async (url) => {
    const payload = { codeword, content: { text: 'Replacement' }, expirationHours: 1 };
    let response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    assert.equal(response.status, 409);

    await Share.updateOne({ codeword, isActive: true }, { $set: { expiresAt: new Date(Date.now() - 1_000) } });
    response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    assert.equal(response.status, 201);
  });
});

test('retrieves public content and returns 404 or 410 for unavailable shares', async () => {
  const liveCode = `${testPrefix}_GET`;
  const expiredCode = `${testPrefix}_OLD`;
  const inactiveCode = `${testPrefix}_OFF`;
  await makeShare({ codeword: liveCode, content: { text: 'Visible text', links: ['https://example.com'] }, passwordHash: 'private-password', deletionTokenHash: 'private-token' }).save();
  await makeShare({ codeword: expiredCode, expiresAt: new Date(Date.now() - 1_000) }).save();
  await makeShare({ codeword: inactiveCode, isActive: false }).save();

  await withApi(async (url) => {
    const liveResponse = await fetch(`${url}/${liveCode.toLowerCase()}`);
    const liveBody = await liveResponse.json();
    assert.equal(liveResponse.status, 200);
    assert.deepEqual(liveBody.data.content, { text: 'Visible text', links: ['https://example.com'] });
    assert.equal(JSON.stringify(liveBody).includes('private-password'), false);
    assert.equal(JSON.stringify(liveBody).includes('private-token'), false);
    assert.equal(liveBody.data._id, undefined);

    const unknownResponse = await fetch(`${url}/${testPrefix}_MISSING`);
    assert.equal(unknownResponse.status, 404);
    const expiredResponse = await fetch(`${url}/${expiredCode}`);
    assert.equal(expiredResponse.status, 410);
    const inactiveResponse = await fetch(`${url}/${inactiveCode}`);
    assert.equal(inactiveResponse.status, 410);
  });
});

test('protects passwords, authorizes a one-time retrieval, and deletes with its private token', async () => {
  const codeword = `${testPrefix}_SECURE`;
  await withApi(async (url) => {
    const created = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ codeword, content: { text: 'protected value' }, password: 'CorrectHorseBattery1', isOneTime: true, maxDownloads: 2, expirationHours: 24 }),
    });
    const createdBody = await created.json();
    assert.equal(created.status, 201);
    assert.match(createdBody.data.deletionToken, /^dk_/);
    assert.equal(createdBody.data.isPasswordProtected, true);
    const saved = await Share.findOne({ codeword }).select('+passwordHash +passwordHashScheme +deletionTokenHash');
    assert.notEqual(saved.passwordHash, 'CorrectHorseBattery1');
    assert.equal(saved.passwordHashScheme, 'bcrypt-sha256-v1');
    assert.ok(saved.deletionTokenHash);
    assert.notEqual(saved.deletionTokenHash, createdBody.data.deletionToken);
    assert.equal(JSON.stringify(createdBody).includes(saved.passwordHash), false);

    const challenge = await fetch(`${url}/${codeword}`);
    assert.equal(challenge.status, 401);
    assert.equal((await challenge.json()).code, 'PASSWORD_REQUIRED');
    const wrong = await fetch(`${url}/${codeword}/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'incorrect' }) });
    assert.equal(wrong.status, 401);
    assert.equal((await Share.findOne({ codeword })).retrievalCount, 0);

    const verified = await fetch(`${url}/${codeword}/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'CorrectHorseBattery1' }) });
    const token = (await verified.json()).data.accessToken;
    assert.equal(verified.status, 200);
    const otherCodeword = `${testPrefix}_OTHER`;
    await makeShare({ codeword: otherCodeword }).save();
    const crossShare = await fetch(`${url}/${otherCodeword}`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(crossShare.status, 401);
    const first = await fetch(`${url}/${codeword}`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(first.status, 200);
    assert.equal((await first.json()).data.content.text, 'protected value');
    const second = await fetch(`${url}/${codeword}`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(second.status, 410);

    const unauthorizedDelete = await fetch(`${url}/${codeword}`, { method: 'DELETE', headers: { 'X-Deletion-Token': 'dk_invalid' } });
    assert.equal(unauthorizedDelete.status, 401);
    const removed = await fetch(`${url}/${codeword}`, { method: 'DELETE', headers: { 'X-Deletion-Token': createdBody.data.deletionToken } });
    assert.equal(removed.status, 200);
    const repeatedDelete = await fetch(`${url}/${codeword}`, { method: 'DELETE', headers: { 'X-Deletion-Token': createdBody.data.deletionToken } });
    assert.equal(repeatedDelete.status, 410);
    const noLongerActive = await fetch(`${url}/${codeword}`);
    assert.equal(noLongerActive.status, 410);
  });
});

test('versioned password hashes handle long UTF-8 passwords and legacy bcrypt hashes', async () => {
  const longPassword = '🔐'.repeat(30);
  const credential = await hashPassword(longPassword);
  assert.equal(credential.scheme, 'bcrypt-sha256-v1');
  assert.equal(await verifyPassword(longPassword, credential.hash, credential.scheme), true);
  assert.equal(await verifyPassword(`${longPassword}x`, credential.hash, credential.scheme), false);
  const legacyHash = await (await import('bcrypt')).default.hash('legacy password', 4);
  assert.equal(await verifyPassword('legacy password', legacyHash), true);
});

test('share access tokens expire', async () => {
  const previousTtl = config.shareAccessTokenTtlSeconds;
  config.shareAccessTokenTtlSeconds = 1;
  try {
    const { token } = createShareAccessToken('share-id');
    assert.equal(verifyShareAccessToken(token).sub, 'share-id');
    await new Promise((resolve) => setTimeout(resolve, 1100));
    assert.equal(verifyShareAccessToken(token), null);
  } finally { config.shareAccessTokenTtlSeconds = previousTtl; }
});

test('limits repeated password verification attempts with HTTP 429', async () => {
  await withApi(async (url) => {
    const statuses = [];
    for (let attempt = 0; attempt < 9; attempt += 1) {
      const response = await fetch(`${url}/${testPrefix}_RATELIM/verify`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'wrong-password' }),
      });
      statuses.push(response.status);
    }
    assert.equal(statuses.at(-1), 429);
    assert.ok(statuses.slice(0, -1).every((status) => status === 401));
  });
});

test('only one concurrent request can consume a one-time retrieval', async () => {
  const codeword = `${testPrefix}_ONCE`;
  await makeShare({ codeword, isOneTime: true }).save();
  await withApi(async (url) => {
    const attempts = await Promise.all([fetch(`${url}/${codeword}`), fetch(`${url}/${codeword}`)]);
    assert.deepEqual(attempts.map((response) => response.status).sort(), [200, 410]);
    assert.equal((await Share.findOne({ codeword })).retrievalCount, 1);
  });
});
