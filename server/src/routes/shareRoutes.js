import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { createShare, retrieveShare, uploadShareFiles, getFileDownloadUrl, getImagePreviewUrl, downloadAllFiles, verifyShareAccess, deleteShare } from '../controllers/shareController.js';
import { uploadFiles } from '../middleware/fileUpload.js';
import { requireShareAccess, shareRetrievalAccess } from '../middleware/shareAccess.js';
import { config } from '../config/env.js';
import { auditSecurityEvent } from '../services/shareSecurity.js';

const shareRouter = Router();
const makeLimit = (limit, event) => rateLimit({
  windowMs: 15 * 60 * 1000,
  limit,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) => {
    auditSecurityEvent(event);
    res.status(429).json({ success: false, message: 'Too many requests. Please try again later.' });
  },
});
const createLimit = makeLimit(config.rateLimits.create, 'rate_limit.share_create');
const retrieveLimit = makeLimit(config.rateLimits.retrieve, 'rate_limit.share_retrieve');
const verifyLimit = makeLimit(config.rateLimits.verify, 'rate_limit.password_verify');
const deleteLimit = makeLimit(config.rateLimits.deletion, 'rate_limit.share_delete');
const fileAccessLimit = makeLimit(config.rateLimits.download, 'rate_limit.download_authorize');
const uploadLimit = makeLimit(20, 'rate_limit.file_upload');

shareRouter.post('/', createLimit, uploadFiles, createShare);
shareRouter.post('/:codeword/verify', verifyLimit, verifyShareAccess);
shareRouter.delete('/:codeword', deleteLimit, deleteShare);
shareRouter.post('/:codeword/files', uploadLimit, requireShareAccess, uploadFiles, uploadShareFiles);
shareRouter.get('/:codeword/files/:fileId/preview', fileAccessLimit, requireShareAccess, getImagePreviewUrl);
shareRouter.get('/:codeword/files/:fileId', fileAccessLimit, requireShareAccess, getFileDownloadUrl);
shareRouter.get('/:codeword/download-all', fileAccessLimit, requireShareAccess, downloadAllFiles);
shareRouter.get('/:codeword', retrieveLimit, shareRetrievalAccess, retrieveShare);

export default shareRouter;
