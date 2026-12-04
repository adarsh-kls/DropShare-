import app from './app.js';
import { config } from './config/env.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startExpirationWorker, stopExpirationWorker } from './jobs/expirationWorker.js';

let httpServer;
let shutdownPromise;

export async function startServer({ startCleanupWorker = true } = {}) {
  try {
    await connectDatabase();
    if (startCleanupWorker) startExpirationWorker();
    httpServer = app.listen(config.port, () => {
      console.log(`DropShare API listening on port ${config.port}`);
    });
    return httpServer;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
    return undefined;
  }
}

export function shutdown(signal = 'shutdown') {
  if (shutdownPromise) return shutdownPromise;

  shutdownPromise = (async () => {
    await stopExpirationWorker();
    console.log(`${signal} received; shutting down DropShare.`);
    if (httpServer) {
      await new Promise((resolve, reject) => {
        httpServer.close((error) => error ? reject(error) : resolve());
      });
      httpServer = undefined;
    }
    await disconnectDatabase();
  })();

  return shutdownPromise;
}

process.once('SIGINT', () => {
  shutdown('SIGINT').then(() => { process.exitCode = 0; }).catch((error) => {
    console.error('Graceful shutdown failed.');
    process.exitCode = 1;
  });
});

process.once('SIGTERM', () => {
  shutdown('SIGTERM').then(() => { process.exitCode = 0; }).catch((error) => {
    console.error('Graceful shutdown failed.');
    process.exitCode = 1;
  });
});

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await startServer();
}
