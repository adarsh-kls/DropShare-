import Share from '../models/Share.js';
import { config } from '../config/env.js';
import { deletePrivateObjects, deletePrivateObjectsDetailed, iteratePrivateObjects } from './storageService.js';

const now = () => new Date();

export async function enqueueShareCleanup(shareId, { expired = false } = {}) {
  const at = now();
  return Share.findOneAndUpdate(
    { _id: shareId, isActive: true },
    { $set: { isActive: false, cleanupPending: true, lifecycleStatus: expired ? 'expired' : 'deletion_pending', cleanupStatus: 'pending', cleanupNextAttemptAt: at, ...(expired ? { expiredAt: at } : {}) } },
    { new: true },
  );
}

function sanitizedError(error) {
  return String(error?.name ?? 'StorageError').replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 80) || 'StorageError';
}

export async function cleanupShare(shareId) {
  const started = now();
  // Atomic claim prevents another process from running this share concurrently.
  const share = await Share.findOneAndUpdate({
    _id: shareId,
    isActive: false,
    cleanupPending: true,
    $or: [{ cleanupStatus: { $in: ['pending', 'failed'] } }, { cleanupStatus: { $exists: false } }],
    $and: [{ $or: [{ cleanupNextAttemptAt: { $exists: false } }, { cleanupNextAttemptAt: { $lte: started } }] }],
  }, { $set: { cleanupStatus: 'processing', lifecycleStatus: 'deleting', cleanupStartedAt: started }, $inc: { cleanupAttempts: 1 } }, { new: true });
  if (!share) return false;
  console.info(JSON.stringify({ event: 'share.cleanup.started', shareId: String(share._id), at: started.toISOString() }));
  const keys = (share.files ?? []).map((file) => file.storageKey).filter((key) => typeof key === 'string');
  if (config.cleanupDryRun) {
    console.info(JSON.stringify({ event: 'share.cleanup.candidate', shareId: String(share._id), fileCount: keys.length, at: now().toISOString(), dryRun: true }));
    await Share.updateOne({ _id: share._id, cleanupStatus: 'processing' }, { $set: {
      cleanupStatus: 'pending', lifecycleStatus: share.expiredAt ? 'expired' : 'deletion_pending',
      cleanupPending: true, cleanupAttempts: Math.max(0, share.cleanupAttempts - 1),
    }, $unset: { cleanupStartedAt: 1 } });
    return 'dry_run';
  }
  const deletion = await deletePrivateObjectsDetailed(keys);
  if (deletion.credentialsUnavailable) {
    const retryAt = new Date(Date.now() + config.cleanupIntervalMinutes * 60_000);
    const attempts = Math.max(0, share.cleanupAttempts - 1);
    await Share.updateOne({ _id: share._id, cleanupStatus: 'processing' }, { $set: {
      cleanupStatus: 'pending', lifecycleStatus: share.expiredAt ? 'expired' : 'deletion_pending',
      cleanupPending: true, cleanupAttempts: attempts, lastCleanupError: 'CredentialsProviderError',
      cleanupNextAttemptAt: retryAt,
    } });
    console.warn(JSON.stringify({
      event: 'share.cleanup.paused', shareId: String(share._id), reason: 'credentials_unavailable',
      retryAt: retryAt.toISOString(), at: now().toISOString(),
    }));
    return 'credentials_unavailable';
  }
  const cleaned = deletion.success;
  if (!cleaned) {
    const attempts = share.cleanupAttempts;
    const terminal = attempts >= config.cleanupMaxAttempts;
    const delayMs = Math.min(24 * 60 * 60 * 1000, 60_000 * (2 ** Math.max(0, attempts - 1)));
    const errorName = 'StorageDeleteFailed';
    await Share.updateOne({ _id: share._id, cleanupStatus: 'processing' }, { $set: {
      cleanupStatus: terminal ? 'failed' : 'pending', lifecycleStatus: terminal ? 'deletion_failed' : (share.expiredAt ? 'expired' : 'deletion_pending'),
      cleanupPending: true, lastCleanupError: sanitizedError({ name: errorName }),
      ...(terminal ? { cleanupNextAttemptAt: null } : { cleanupNextAttemptAt: new Date(Date.now() + delayMs) }),
    } });
    console.error(JSON.stringify({ event: 'share.cleanup.failed', shareId: String(share._id), attempts, at: now().toISOString() }));
    if (!terminal) console.info(JSON.stringify({ event: 'share.cleanup.retry_scheduled', shareId: String(share._id), attempts, at: now().toISOString() }));
    return false;
  }
  await Share.updateOne({ _id: share._id, isActive: false, cleanupStatus: 'processing' }, { $set: {
    cleanupStatus: 'completed', lifecycleStatus: 'deleted', cleanupPending: false, cleanupCompletedAt: now(), deletedAt: now(), files: [], content: { text: '', links: [] },
  }, $unset: { lastCleanupError: 1, cleanupNextAttemptAt: 1, passwordHash: 1, passwordHashScheme: 1 } });
  console.info(JSON.stringify({ event: 'share.cleanup.completed', shareId: String(share._id), fileCount: keys.length, at: now().toISOString() }));
  return true;
}

export async function runCleanupBatch() {
  const at = now();
  await Share.updateMany({ isActive: true, expiresAt: { $lte: at } }, { $set: { isActive: false, cleanupPending: true, lifecycleStatus: 'expired', cleanupStatus: 'pending', expiredAt: at, cleanupNextAttemptAt: at } });
  const leaseMinutes = Math.max(30, config.cleanupIntervalMinutes * 4);
  const staleBefore = new Date(at.getTime() - leaseMinutes * 60_000);
  const recovered = await Share.updateMany({ isActive: false, cleanupPending: true, cleanupStatus: 'processing', $or: [{ cleanupStartedAt: { $lte: staleBefore } }, { cleanupStartedAt: { $exists: false } }] }, [{ $set: { cleanupStatus: 'pending', cleanupNextAttemptAt: at, lifecycleStatus: { $cond: [{ $ne: [{ $type: '$expiredAt' }, 'missing'] }, 'expired', 'deletion_pending'] } } }, { $unset: 'cleanupStartedAt' }]);
  if (recovered.modifiedCount) console.warn(JSON.stringify({ event: 'share.cleanup.stale_recovered', count: recovered.modifiedCount, leaseMinutes, at: at.toISOString() }));
  const candidates = await Share.find({ isActive: false, cleanupPending: true, $and: [{ $or: [{ cleanupStatus: { $in: ['pending', 'failed'] } }, { cleanupStatus: { $exists: false } }] }, { $or: [{ cleanupAttempts: { $lt: config.cleanupMaxAttempts } }, { cleanupAttempts: { $exists: false } }] }, { $or: [{ cleanupNextAttemptAt: { $exists: false } }, { cleanupNextAttemptAt: { $lte: at } }] }] }).select('_id').limit(config.cleanupBatchSize).lean();
  for (const candidate of candidates) {
    const result = await cleanupShare(candidate._id);
    if (result === 'credentials_unavailable') return candidates.length;
  }
  try {
    await cleanupOrphanObjects();
  } catch (error) {
    if (error?.name === 'CredentialsProviderError') {
      console.warn(JSON.stringify({ event: 'share.cleanup.paused', reason: 'credentials_unavailable', operation: 'orphan_scan', at: now().toISOString() }));
      return candidates.length;
    }
    throw error;
  }
  return candidates.length;
}

export async function cleanupOrphanObjects() {
  const cutoff = new Date(Date.now() - config.orphanFileGraceHours * 60 * 60 * 1000);
  for await (const object of iteratePrivateObjects()) {
    if (!object.Key || !/^shares\/[a-f\d]{24}\/[a-f\d-]{36}$/i.test(object.Key) || !object.LastModified || object.LastModified > cutoff) continue;
    const referenced = await Share.exists({ 'files.storageKey': object.Key });
    if (referenced) continue;
    console.info(JSON.stringify({ event: 'share.orphan.candidate', storageKey: object.Key, at: now().toISOString(), dryRun: config.cleanupDryRun }));
    if (!config.cleanupDryRun && !(await deletePrivateObjects([object.Key]))) {
      console.error(JSON.stringify({ event: 'share.orphan.delete_failed', errorName: 'StorageDeleteFailed', at: now().toISOString() }));
    }
  }
}
