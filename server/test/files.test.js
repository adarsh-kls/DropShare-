import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { after, before, test } from 'node:test';

process.env.AWS_REGION ??= 'us-east-1';
process.env.AWS_ACCESS_KEY_ID ??= 'dropkey-test-access-key';
process.env.AWS_SECRET_ACCESS_KEY ??= 'dropkey-test-secret-key';
process.env.NODE_ENV = 'test';

const [{ default: app }, database, shareModel, environment, storage] = await Promise.all([
  import('../src/app.js'),
  import('../src/config/database.js'),
  import('../src/models/Share.js'),
  import('../src/config/env.js'),
  import('../src/config/s3.js'),
]);

const { connectDatabase, disconnectDatabase } = database;
const { default: Share } = shareModel;
const { config } = environment;
const { s3Client } = storage;
const { putPrivateObject } = await import('../src/services/storageService.js');
const prefix = `F4${randomBytes(4).toString('hex').toUpperCase()}`;
const storedObjects = new Map();
const deletedKeys = [];
let putAttempts = 0;
let failPutAt = 0;
let server;
let baseUrl;
const originalSend = s3Client.send;

function pngBytes() {
  return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
}

function textBytes(text = 'safe text') {
  return Buffer.from(text, 'utf8');
}

function emptyZipBytes() {
  return Buffer.from([0x50, 0x4b, 0x05, 0x06, ...Array(18).fill(0)]);
}

function createForm(codeword, files, { text = '', links = [], password, isOneTime = false, maxDownloads } = {}) {
  const form = new FormData();
  form.append('codeword', codeword);
  form.append('text', text);
  form.append('links', JSON.stringify(links));
  form.append('expirationHours', '24');
  if (password) form.append('password', password);
  form.append('isOneTime', String(isOneTime));
  if (maxDownloads) form.append('maxDownloads', String(maxDownloads));
  for (const file of files) form.append('files', new Blob([file.bytes], { type: file.mimeType }), file.name);
  return form;
}

async function postCreate(codeword, files, content) {
  return fetch(`${baseUrl}/api/shares`, { method: 'POST', body: createForm(codeword, files, content) });
}

async function postFiles(codeword, files) {
  return fetch(`${baseUrl}/api/shares/${encodeURIComponent(codeword)}/files`, {
    method: 'POST',
    body: createForm(codeword, files),
  });
}

function mockS3() {
  s3Client.send = async (command) => {
    const { Bucket, Key, Body } = command.input;
    assert.equal(Bucket, 'dropkey-test-bucket');
    if (command.constructor.name === 'PutObjectCommand') {
      const attempt = ++putAttempts;
      const chunks = [];
      for await (const chunk of Body) chunks.push(Buffer.from(chunk));
      if (failPutAt === attempt) throw Object.assign(new Error('simulated S3 failure'), { name: 'S3ServiceException' });
      storedObjects.set(Key, Buffer.concat(chunks));
      return {};
    }
    if (command.constructor.name === 'DeleteObjectCommand') {
      deletedKeys.push(Key);
      storedObjects.delete(Key);
      return {};
    }
    if (command.constructor.name === 'GetObjectCommand') {
      const object = storedObjects.get(Key);
      if (!object) throw Object.assign(new Error('missing object'), { name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } });
      return { Body: Readable.from([object]) };
    }
    throw new Error(`Unexpected S3 command: ${command.constructor.name}`);
  };
}

before(async () => {
  config.shareAccessTokenSecret ??= 'dropkey-test-access-token-secret-at-least-32-chars';
  config.awsRegion = 'us-east-1';
  config.awsS3Bucket = 'dropkey-test-bucket';
  await connectDatabase();
  await Share.init();
  mockS3();
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await Share.deleteMany({ codeword: new RegExp(`^${prefix}`) });
  await disconnectDatabase();
  s3Client.send = originalSend;
});

test('creates a file-only share with multiple files and returns only safe metadata', async () => {
  const codeword = `${prefix}_MULTI`;
  const response = await postCreate(codeword, [
    { name: 'photo.png', mimeType: 'image/png', bytes: pngBytes() },
    { name: 'notes.txt', mimeType: 'text/plain', bytes: textBytes('hello') },
    { name: 'empty.zip', mimeType: 'application/zip', bytes: emptyZipBytes() },
  ]);
  const body = await response.json();
  assert.equal(response.status, 201);
  assert.deepEqual(body.data.contentTypes, ['files']);
  assert.equal(body.data.files.length, 3);
  assert.equal(body.data.files[0].isImage, true);
  assert.equal('storageKey' in body.data.files[0], false);
  assert.equal(storedObjects.size, 3);

  const retrieved = await fetch(`${baseUrl}/api/shares/${codeword}`);
  const result = await retrieved.json();
  assert.equal(retrieved.status, 200);
  assert.equal(result.data.files.length, 3);
  assert.equal('storageKey' in result.data.files[0], false);

  const { fileId } = result.data.files[0];
  const download = await fetch(`${baseUrl}/api/shares/${codeword}/files/${fileId}`);
  const downloadData = await download.json();
  assert.equal(download.status, 200);
  assert.equal(downloadData.data.expiresIn, 120);
  assert.match(downloadData.data.downloadUrl, /X-Amz-Signature=/);

  const preview = await fetch(`${baseUrl}/api/shares/${codeword}/files/${fileId}/preview`);
  assert.equal(preview.status, 200);
  assert.match((await preview.json()).data.downloadUrl, /X-Amz-Signature=/);
  const invalidPreview = await fetch(`${baseUrl}/api/shares/${codeword}/files/${result.data.files[1].fileId}/preview`);
  assert.equal(invalidPreview.status, 400);

  const archiveResponse = await fetch(`${baseUrl}/api/shares/${codeword}/download-all`);
  const archive = Buffer.from(await archiveResponse.arrayBuffer());
  assert.equal(archiveResponse.status, 200);
  assert.equal(archive.subarray(0, 2).toString('ascii'), 'PK');
});

test('adds files to an existing share and rejects unsupported or mismatched content', async () => {
  const codeword = `${prefix}_ADD`;
  const created = await fetch(`${baseUrl}/api/shares`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ codeword, content: { text: 'existing text' }, expirationHours: 24 }),
  });
  assert.equal(created.status, 201);

  const uploaded = await postFiles(codeword, [{ name: 'more.txt', mimeType: 'text/plain', bytes: textBytes() }]);
  assert.equal(uploaded.status, 201);
  assert.equal((await uploaded.json()).data.files.length, 1);

  const beforeInvalid = putAttempts;
  const mismatch = await postFiles(codeword, [{ name: 'fake.jpg', mimeType: 'image/jpeg', bytes: Buffer.from('%PDF-not-a-jpeg') }]);
  assert.equal(mismatch.status, 400);
  assert.equal(putAttempts, beforeInvalid);

  const unsupported = await postFiles(codeword, [{ name: 'active.svg', mimeType: 'image/svg+xml', bytes: Buffer.from('<svg/>') }]);
  assert.equal(unsupported.status, 400);
  assert.equal(putAttempts, beforeInvalid);
  const executable = await postFiles(codeword, [{ name: 'renamed.txt', mimeType: 'text/plain', bytes: Buffer.from('MZ\u0000\u0000program') }]);
  assert.equal(executable.status, 400);
  assert.equal(putAttempts, beforeInvalid);
  const mimeMismatch = await postFiles(codeword, [{ name: 'wrong.png', mimeType: 'image/jpeg', bytes: pngBytes() }]);
  assert.equal(mimeMismatch.status, 400);
  assert.equal(putAttempts, beforeInvalid);
});

test('enforces per-request file count and per-share byte limits', async () => {
  const codeword = `${prefix}_LIMIT`;
  const manyFiles = Array.from({ length: 11 }, (_, index) => ({ name: `f${index}.txt`, mimeType: 'text/plain', bytes: textBytes('x') }));
  const countResponse = await postCreate(codeword, manyFiles, { text: 'has text' });
  assert.equal(countResponse.status, 400);

  const createResponse = await fetch(`${baseUrl}/api/shares`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ codeword, content: { text: 'has text' }, expirationHours: 24 }),
  });
  assert.equal(createResponse.status, 201);

  const previousLimit = config.maxShareSizeBytes;
  const previousFileLimit = config.maxFileSizeBytes;
  config.maxShareSizeBytes = 3;
  try {
    const overTotal = await postFiles(codeword, [{ name: 'four.txt', mimeType: 'text/plain', bytes: textBytes('four') }]);
    assert.equal(overTotal.status, 413);
    config.maxShareSizeBytes = previousLimit;
    config.maxFileSizeBytes = 3;
    const overFile = await postFiles(codeword, [{ name: 'also-four.txt', mimeType: 'text/plain', bytes: textBytes('four') }]);
    assert.equal(overFile.status, 413);
  } finally {
    config.maxShareSizeBytes = previousLimit;
    config.maxFileSizeBytes = previousFileLimit;
  }
});

test('rejects expired shares and files belonging to a different share', async () => {
  const codeword = `${prefix}_OWNER`;
  const created = await postCreate(codeword, [{ name: 'owner.txt', mimeType: 'text/plain', bytes: textBytes() }]);
  const createdData = (await created.json()).data;
  const fileId = createdData.files[0].fileId;
  const otherCodeword = `${prefix}_OTHER`;
  await fetch(`${baseUrl}/api/shares`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ codeword: otherCodeword, content: { text: 'other' }, expirationHours: 24 }),
  });

  const wrongOwner = await fetch(`${baseUrl}/api/shares/${otherCodeword}/files/${fileId}`);
  assert.equal(wrongOwner.status, 404);
  const invalidId = await fetch(`${baseUrl}/api/shares/${codeword}/files/not-a-file-id`);
  assert.equal(invalidId.status, 400);

  await Share.updateOne({ codeword }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  const expiredDownload = await fetch(`${baseUrl}/api/shares/${codeword}/files/${fileId}`);
  assert.equal(expiredDownload.status, 410);
  const expiredUpload = await postFiles(codeword, [{ name: 'later.txt', mimeType: 'text/plain', bytes: textBytes() }]);
  assert.equal(expiredUpload.status, 410);
});

test('atomically enforces maximum download authorizations', async () => {
  const codeword = `${prefix}_DLIMIT`;
  const created = await fetch(`${baseUrl}/api/shares`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ codeword, content: { text: 'limited' }, expirationHours: 24, maxDownloads: 1 }),
  });
  assert.equal(created.status, 201);
  const uploaded = await postFiles(codeword, [{ name: 'limited.txt', mimeType: 'text/plain', bytes: textBytes() }]);
  assert.equal(uploaded.status, 201);
  const share = await Share.findOne({ codeword });
  const [first, second] = await Promise.all([
    fetch(`${baseUrl}/api/shares/${codeword}/files/${share.files[0].fileId}`),
    fetch(`${baseUrl}/api/shares/${codeword}/files/${share.files[0].fileId}`),
  ]);
  assert.deepEqual([first.status, second.status].sort(), [200, 410]);
  assert.equal((await Share.findOne({ codeword })).downloadCount, 1);
});

test('password access protects file previews, downloads, and ZIP streams', async () => {
  const codeword = `${prefix}_LOCKED`;
  const password = 'CorrectHorseBattery1';
  const created = await postCreate(codeword, [{ name: 'private.png', mimeType: 'image/png', bytes: pngBytes() }], { password });
  const createdBody = await created.json();
  assert.equal(created.status, 201);
  const fileId = createdBody.data.files[0].fileId;
  const unauthorized = await fetch(`${baseUrl}/api/shares/${codeword}/files/${fileId}`);
  assert.equal(unauthorized.status, 401);
  const unauthorizedPreview = await fetch(`${baseUrl}/api/shares/${codeword}/files/${fileId}/preview`);
  assert.equal(unauthorizedPreview.status, 401);
  const verified = await fetch(`${baseUrl}/api/shares/${codeword}/verify`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }),
  });
  assert.equal(verified.status, 200);
  const token = (await verified.json()).data.accessToken;
  const headers = { Authorization: `Bearer ${token}` };
  const retrieved = await fetch(`${baseUrl}/api/shares/${codeword}`, { headers });
  assert.equal(retrieved.status, 200);
  const download = await fetch(`${baseUrl}/api/shares/${codeword}/files/${fileId}`, { headers });
  assert.equal(download.status, 200);
  const preview = await fetch(`${baseUrl}/api/shares/${codeword}/files/${fileId}/preview`, { headers });
  assert.equal(preview.status, 200);
  const archiveDenied = await fetch(`${baseUrl}/api/shares/${codeword}/download-all`);
  assert.equal(archiveDenied.status, 401);
  const archive = await fetch(`${baseUrl}/api/shares/${codeword}/download-all`, { headers });
  assert.equal(archive.status, 200);
  assert.equal(Buffer.from(await archive.arrayBuffer()).subarray(0, 2).toString('ascii'), 'PK');
});

test('one-time file access uses a temporary token and deletion cleans its private object', async () => {
  const codeword = `${prefix}_ONEFILE`;
  const created = await postCreate(codeword, [{ name: 'once.txt', mimeType: 'text/plain', bytes: textBytes() }], { isOneTime: true });
  const createdBody = await created.json();
  assert.equal(created.status, 201);
  const fileId = createdBody.data.files[0].fileId;
  const retrieved = await fetch(`${baseUrl}/api/shares/${codeword}`);
  const retrievedBody = await retrieved.json();
  assert.equal(retrieved.status, 200);
  assert.ok(retrievedBody.data.accessToken);
  const denied = await fetch(`${baseUrl}/api/shares/${codeword}/files/${fileId}`);
  assert.equal(denied.status, 401);
  const access = await fetch(`${baseUrl}/api/shares/${codeword}/files/${fileId}`, { headers: { Authorization: `Bearer ${retrievedBody.data.accessToken}` } });
  assert.equal(access.status, 200);
  const share = await Share.findOne({ codeword });
  const storageKey = share.files[0].storageKey;
  assert.equal(storedObjects.has(storageKey), true);
  const deleted = await fetch(`${baseUrl}/api/shares/${codeword}`, { method: 'DELETE', headers: { 'X-Deletion-Token': createdBody.data.deletionToken } });
  assert.equal(deleted.status, 200);
  assert.equal(storedObjects.has(storageKey), false);
});


test('cleans up earlier S3 uploads when a later object upload fails', async () => {
  const codeword = `${prefix}_S3FAIL`;
  failPutAt = putAttempts + 2;
  const deletedBefore = deletedKeys.length;
  try {
    const response = await postCreate(codeword, [
      { name: 'one.txt', mimeType: 'text/plain', bytes: textBytes('first') },
      { name: 'two.txt', mimeType: 'text/plain', bytes: textBytes('second') },
    ]);
    assert.equal(response.status, 502);
    assert.equal(deletedKeys.length, deletedBefore + 1);
  } finally {
    failPutAt = 0;
  }
});

test('cleans up S3 objects when MongoDB persistence fails', async () => {
  const codeword = `${prefix}_DBFAIL`;
  const originalSave = Share.prototype.save;
  const deletedBefore = deletedKeys.length;
  Share.prototype.save = async function failSave() { throw new Error('simulated MongoDB persistence failure'); };
  try {
    const response = await postCreate(codeword, [{ name: 'rollback.txt', mimeType: 'text/plain', bytes: textBytes() }]);
    assert.equal(response.status, 500);
    assert.equal(deletedKeys.length, deletedBefore + 1);
  } finally {
    Share.prototype.save = originalSave;
  }
});

test('returns a safe error if an S3 object is missing from a ZIP download', async () => {
  const codeword = `${prefix}_MISSINGOBJ`;
  const created = await postCreate(codeword, [{ name: 'missing.txt', mimeType: 'text/plain', bytes: textBytes() }]);
  assert.equal(created.status, 201);
  const share = await Share.findOne({ codeword });
  storedObjects.delete(share.files[0].storageKey);

  const response = await fetch(`${baseUrl}/api/shares/${codeword}/download-all`);
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { success: false, message: 'Could not prepare the archive download.' });
});

test('closes a disk stream safely when S3 rejects before reading it', async () => {
  const previousSend = s3Client.send;
  s3Client.send = async () => { throw Object.assign(new Error('credentials unavailable'), { name: 'CredentialsProviderError' }); };
  try {
    await assert.rejects(putPrivateObject({
      storageKey: `shares/test/${randomBytes(8).toString('hex')}`,
      filePath: `${process.env.TEMP ?? process.env.TMP}/dropkey-missing-${randomBytes(8).toString('hex')}`,
      size: 5,
      mimeType: 'text/plain',
      checksum: '00',
    }), /credentials unavailable/);
  } finally {
    s3Client.send = previousSend;
  }
});
