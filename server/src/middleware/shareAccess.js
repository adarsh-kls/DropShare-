import Share from '../models/Share.js';
import { normalizeCodeword } from '../utils/codewordValidator.js';
import { verifyShareAccessToken, authError } from '../services/shareSecurity.js';
import { enqueueShareCleanup } from '../services/cleanupService.js';

export async function loadRequestedShare(req) {
  const codeword = normalizeCodeword(req.params.codeword);
  const share = await Share.findOne({ codeword, isActive: true });
  if (!share) {
    const existing = await Share.findOne({ codeword }).sort({ updatedAt: -1 });
    const error = new Error(existing ? (existing.expiresAt <= new Date() ? 'This share has expired.' : 'This share is no longer active.') : 'No share was found for that codeword.');
    error.statusCode = existing ? 410 : 404;
    throw error;
  }
  if (share.expiresAt <= new Date()) {
    await enqueueShareCleanup(share._id, { expired: true });
    const error = new Error('This share has expired.');
    error.statusCode = 410;
    throw error;
  }
  return share;
}

export function shareAccess({ allowChallenge = false } = {}) {
  return async (req, res, next) => {
    try {
      const share = await loadRequestedShare(req);
      req.share = share;
      const authHeader = req.get('authorization');
      const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
      const claims = token ? verifyShareAccessToken(token) : null;
      if (token && (!claims || claims.sub !== String(share._id))) throw authError();
      req.shareAuthorized = Boolean(claims && claims.sub === String(share._id));

      const mustAuthorize = share.isPasswordProtected || share.isOneTime;
      if (mustAuthorize && !req.shareAuthorized && !allowChallenge) throw authError();
      if (share.isOneTime && share.retrievalCount > 0 && !req.shareAuthorized) {
        const error = new Error('This one-time share has already been retrieved.');
        error.statusCode = 410;
        throw error;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

export const requireShareAccess = shareAccess();
export const shareRetrievalAccess = shareAccess({ allowChallenge: true });
