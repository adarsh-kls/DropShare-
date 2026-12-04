import { S3Client } from '@aws-sdk/client-s3';
import { config } from './env.js';

// Credentials come from the AWS SDK's standard provider chain. Never expose this client to the browser.
export const s3Client = new S3Client({
  ...(config.awsRegion ? { region: config.awsRegion } : {}),
});

export function getS3Bucket() {
  if (!config.awsRegion || !config.awsS3Bucket) {
    const error = new Error('File storage is not configured. Set AWS_REGION and AWS_S3_BUCKET.');
    error.statusCode = 503;
    throw error;
  }
  return config.awsS3Bucket;
}
