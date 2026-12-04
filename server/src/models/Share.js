import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';

const { Schema } = mongoose;

const fileSchema = new Schema({
  fileId: { type: String, default: randomUUID, required: true },
  originalName: { type: String, required: true, trim: true },
  storageKey: { type: String, required: true, trim: true },
  mimeType: { type: String, required: true, trim: true },
  detectedMimeType: { type: String, trim: true },
  checksum: { type: String, trim: true },
  size: { type: Number, required: true, min: 0 },
  uploadedAt: { type: Date, default: Date.now, required: true },
}, { _id: false, strict: true });

const contentSchema = new Schema({
  text: { type: String },
  links: {
    type: [{
      type: String,
      trim: true,
      validate: {
        validator(value) {
          try {
            const url = new URL(value);
            return url.protocol === 'http:' || url.protocol === 'https:';
          } catch {
            return false;
          }
        },
        message: 'Links must be valid HTTP or HTTPS URLs.',
      },
    }],
    default: [],
  },
}, { _id: false, strict: true });

function removeSensitiveFields(_document, serialized) {
  delete serialized.passwordHash;
  delete serialized.passwordHashScheme;
  delete serialized.deletionTokenHash;
  return serialized;
}

const shareSchema = new Schema({
  codeword: {
    type: String,
    required: true,
    trim: true,
    set: (value) => typeof value === 'string' ? value.trim().toUpperCase() : value,
    minlength: 4,
    maxlength: 32,
    match: [/^[A-Z0-9_-]+$/, 'Codewords may contain only letters, numbers, underscores and hyphens.'],
  },
  content: {
    type: contentSchema,
    required: true,
    default: () => ({}),
  },
  files: { type: [fileSchema], default: [] },
  passwordHash: { type: String, select: false },
  passwordHashScheme: { type: String, select: false, enum: ['bcrypt-sha256-v1'] },
  isPasswordProtected: { type: Boolean, default: false },
  expiresAt: { type: Date, required: true },
  deletionTokenHash: { type: String, select: false },
  isOneTime: { type: Boolean, default: false },
  retrievalCount: { type: Number, default: 0, min: 0, validate: Number.isInteger },
  cleanupPending: { type: Boolean, default: false },
  lifecycleStatus: { type: String, enum: ['active', 'expired', 'deletion_pending', 'deleting', 'deleted', 'deletion_failed'], default: 'active', required: true },
  cleanupStatus: { type: String, enum: ['pending', 'processing', 'completed', 'failed'], default: 'pending', required: true },
  expiredAt: Date,
  deletedAt: Date,
  cleanupStartedAt: Date,
  cleanupCompletedAt: Date,
  cleanupAttempts: { type: Number, default: 0, min: 0 },
  cleanupNextAttemptAt: Date,
  lastCleanupError: { type: String, maxlength: 300 },
  isActive: { type: Boolean, default: true, required: true },
  downloadCount: { type: Number, default: 0, min: 0, validate: Number.isInteger },
  maxDownloads: { type: Number, min: 1, validate: Number.isInteger },
}, {
  timestamps: true,
  strict: true,
  optimisticConcurrency: true,
  toJSON: { transform: removeSensitiveFields },
  toObject: { transform: removeSensitiveFields },
});

shareSchema.pre('validate', function validateShareContent(next) {
  const hasText = typeof this.content?.text === 'string' && this.content.text.trim().length > 0;
  const hasLinks = Array.isArray(this.content?.links) && this.content.links.length > 0;
  const hasFiles = Array.isArray(this.files) && this.files.length > 0;

  if (!hasText && !hasLinks && !hasFiles) {
    this.invalidate('content', 'A share must contain non-empty text, at least one link, or at least one file.');
  }

  next();
});

shareSchema.index(
  { codeword: 1 },
  {
    name: 'active_codeword_unique',
    unique: true,
    partialFilterExpression: { isActive: true },
  },
);
shareSchema.index({ expiresAt: 1 }, { name: 'expires_at_lookup' });
shareSchema.index({ cleanupStatus: 1, cleanupNextAttemptAt: 1, expiresAt: 1 }, { name: 'cleanup_worker_lookup' });

const Share = mongoose.models.Share ?? mongoose.model('Share', shareSchema);

export default Share;
