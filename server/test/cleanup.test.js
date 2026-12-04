import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { config } from '../src/config/env.js';
import Share from '../src/models/Share.js';
import { s3Client } from '../src/config/s3.js';
import { cleanupShare, runCleanupBatch } from '../src/services/cleanupService.js';

const prefix = `C${randomBytes(5).toString('hex').toUpperCase()}`;
const originalSend = s3Client.send;
let deleteCalls = 0;

function makeCleanupShare(suffix, overrides = {}) {
  return new Share({
    codeword: `${prefix}_${suffix}`,
    content: { text: 'cleanup test content' },
    files: [{ originalName: 'sample.txt', storageKey: `shares/${randomBytes(12).toString('hex')}/${randomBytes(16).toString('hex')}`, mimeType: 'text/plain', size: 6 }],
    expiresAt: new Date(Date.now() + 60_000),
    isActive: false,
    cleanupPending: true,
    lifecycleStatus: 'deletion_pending',
    cleanupStatus: 'pending',
    cleanupNextAttemptAt: new Date(Date.now() - 1_000),
    passwordHash: 'bcrypt hash',
    passwordHashScheme: 'bcrypt-sha256-v1',
    deletionTokenHash: 'one-way token hash',
    ...overrides,
  });
}

before(async () => {
  await connectDatabase();
  await Share.init();
  s3Client.send = async (command) => {
    if (command.constructor.name === 'DeleteObjectCommand') {
      deleteCalls += 1;
      return {};
    }
    if (command.constructor.name === 'ListObjectsV2Command') return { Contents: [], IsTruncated: false };
    throw new Error(`Unexpected mocked S3 command: ${command.constructor.name}`);
  };
});

beforeEach(async () => {
  await Share.deleteMany({ codeword: new RegExp(`^${prefix}_`) });
  deleteCalls = 0;
  config.cleanupDryRun = false;
});

after(async () => {
  config.cleanupDryRun = false;
  s3Client.send = originalSend;
  await Share.deleteMany({ codeword: new RegExp(`^${prefix}_`) });
  await disconnectDatabase();
});

test('cleanup deletes file objects and strips content and password credentials from the tombstone', async () => {
  const share = await makeCleanupShare('DONE').save();
  assert.equal(await cleanupShare(share._id), true);
  const cleaned = await Share.findById(share._id).select('+passwordHash +passwordHashScheme +deletionTokenHash');
  assert.equal(deleteCalls, 1);
  assert.equal(cleaned.cleanupStatus, 'completed');
  assert.equal(cleaned.files.length, 0);
  assert.deepEqual(cleaned.content.toObject(), { text: '', links: [] });
  assert.equal(cleaned.passwordHash, undefined);
  assert.equal(cleaned.passwordHashScheme, undefined);
  assert.equal(cleaned.deletionTokenHash, 'one-way token hash');
});

test('dry-run cleanup leaves file references and retry state unchanged', async () => {
  const share = await makeCleanupShare('DRY').save();
  config.cleanupDryRun = true;
  assert.equal(await cleanupShare(share._id), 'dry_run');
  const untouched = await Share.findById(share._id);
  assert.equal(deleteCalls, 0);
  assert.equal(untouched.cleanupStatus, 'pending');
  assert.equal(untouched.cleanupAttempts, 0);
  assert.equal(untouched.files.length, 1);
});

test('cleanup worker reclaims a stale processing job after restart', async () => {
  const share = await makeCleanupShare('STALE', {
    cleanupStatus: 'processing',
    lifecycleStatus: 'deleting',
    cleanupStartedAt: new Date(Date.now() - 60 * 60_000),
    cleanupNextAttemptAt: undefined,
  }).save();
  await runCleanupBatch();
  const recovered = await Share.findById(share._id);
  assert.equal(deleteCalls, 1);
  assert.equal(recovered.cleanupStatus, 'completed');
  assert.equal(recovered.lifecycleStatus, 'deleted');
});

test('missing S3 credentials pause cleanup without consuming attempts', async () => {
  const share = await makeCleanupShare('NOAUTH').save();
  s3Client.send = async () => {
    const error = new Error('credentials unavailable');
    error.name = 'CredentialsProviderError';
    throw error;
  };
  assert.equal(await cleanupShare(share._id), 'credentials_unavailable');
  const paused = await Share.findById(share._id);
  assert.equal(paused.cleanupStatus, 'pending');
  assert.equal(paused.cleanupAttempts, 0);
  assert.equal(paused.files.length, 1);
  s3Client.send = async (command) => {
    if (command.constructor.name === 'DeleteObjectCommand') { deleteCalls += 1; return {}; }
    if (command.constructor.name === 'ListObjectsV2Command') return { Contents: [], IsTruncated: false };
    throw new Error(`Unexpected mocked S3 command: ${command.constructor.name}`);
  };
});
