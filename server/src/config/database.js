import mongoose from 'mongoose';
import { config } from './env.js';

let connectionPromise;

mongoose.connection.on('connected', () => {
  console.log('MongoDB connected.');
});

mongoose.connection.on('disconnected', () => {
  console.warn('MongoDB disconnected.');
});

mongoose.connection.on('error', () => {
  console.error('MongoDB connection error.');
});

export async function connectDatabase() {
  if (mongoose.connection.readyState === 1) return mongoose.connection;
  if (connectionPromise) return connectionPromise;

  connectionPromise = mongoose.connect(config.mongoUri)
    .then(() => mongoose.connection)
    .catch((error) => {
      throw new Error('Failed to connect to MongoDB. Verify MONGO_URI and ensure MongoDB is available.', { cause: error });
    })
    .finally(() => {
      if (mongoose.connection.readyState !== 1) connectionPromise = undefined;
    });

  return connectionPromise;
}

export async function disconnectDatabase() {
  connectionPromise = undefined;
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
}

export function getDatabaseStatus() {
  const statusByState = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting',
  };

  return statusByState[mongoose.connection.readyState] ?? 'disconnected';
}
