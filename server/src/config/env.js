import dotenv from 'dotenv';

dotenv.config();

if (process.env.CLEANUP_DRY_RUN !== undefined && !['true', 'false'].includes(process.env.CLEANUP_DRY_RUN)) {
  throw new Error('CLEANUP_DRY_RUN must be true or false.');
}

const requiredVariables = ['PORT', 'CLIENT_URL', 'MONGO_URI'];
const missingVariables = requiredVariables.filter((name) => !process.env[name]?.trim());

if (missingVariables.length > 0) {
  throw new Error(`Missing required environment variable(s): ${missingVariables.join(', ')}. Set them in server/.env or the process environment.`);
}

const port = Number(process.env.PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

let clientUrl;
try {
  clientUrl = new URL(process.env.CLIENT_URL).origin;
} catch {
  throw new Error('CLIENT_URL must be a valid absolute URL, such as http://localhost:5173.');
}

export const config = {
  port,
  clientUrl,
  mongoUri: process.env.MONGO_URI,
  nodeEnv: process.env.NODE_ENV ?? 'development',
  awsRegion: process.env.AWS_REGION,
  awsS3Bucket: process.env.AWS_S3_BUCKET,
  shareAccessTokenSecret: process.env.SHARE_ACCESS_TOKEN_SECRET,
  shareAccessTokenTtlSeconds: readPositiveInteger('SHARE_ACCESS_TOKEN_TTL_SECONDS', 600),
  passwordMinLength: readPositiveInteger('SHARE_PASSWORD_MIN_LENGTH', 10),
  trustProxyHops: readNonNegativeInteger('TRUST_PROXY_HOPS', 0),
  rateLimits: {
    create: readPositiveInteger('RATE_LIMIT_CREATE', 30),
    retrieve: readPositiveInteger('RATE_LIMIT_RETRIEVE', 120),
    verify: readPositiveInteger('RATE_LIMIT_VERIFY', 10),
    deletion: readPositiveInteger('RATE_LIMIT_DELETE', 10),
    download: readPositiveInteger('RATE_LIMIT_DOWNLOAD', 60),
  },
  maxFilesPerRequest: readPositiveInteger('MAX_FILES_PER_REQUEST', 10),
  maxFilesPerShare: readPositiveInteger('MAX_FILES_PER_SHARE', 40),
  maxFileSizeBytes: readPositiveInteger('MAX_FILE_SIZE_MB', 25) * 1024 * 1024,
  maxShareSizeBytes: readPositiveInteger('MAX_SHARE_SIZE_MB', 100) * 1024 * 1024,
  cleanupIntervalMinutes: readPositiveInteger('CLEANUP_INTERVAL_MINUTES', 5),
  cleanupBatchSize: readPositiveInteger('CLEANUP_BATCH_SIZE', 50),
  cleanupMaxAttempts: readPositiveInteger('CLEANUP_MAX_ATTEMPTS', 5),
  cleanupDryRun: process.env.CLEANUP_DRY_RUN === 'true',
  orphanFileGraceHours: readPositiveInteger('ORPHAN_FILE_GRACE_HOURS', 24),
};

function readPositiveInteger(name, fallback) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return value;
}

function readNonNegativeInteger(name, fallback) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 0) throw new Error(`${name} must be a non-negative integer.`);
  return value;
}

if (config.maxFileSizeBytes > config.maxShareSizeBytes) {
  throw new Error('MAX_FILE_SIZE_MB cannot be larger than MAX_SHARE_SIZE_MB.');
}
