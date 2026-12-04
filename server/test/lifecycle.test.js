import assert from 'node:assert/strict';
import { test } from 'node:test';
import { config } from '../src/config/env.js';
import { getDatabaseStatus } from '../src/config/database.js';
import { shutdown, startServer } from '../src/server.js';

test('graceful shutdown closes the HTTP listener and MongoDB', async () => {
  config.port = 5015;
  const httpServer = await startServer({ startCleanupWorker: false });
  assert.ok(httpServer?.listening);
  assert.equal(getDatabaseStatus(), 'connected');

  await shutdown('test shutdown');

  assert.equal(httpServer.listening, false);
  assert.equal(getDatabaseStatus(), 'disconnected');
});
