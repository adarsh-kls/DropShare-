import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { test } from 'node:test';

function launchServer({ port, mongoUri }) {
  const child = spawn(process.execPath, ['src/server.js'], {
    env: { ...process.env, PORT: String(port), MONGO_URI: mongoUri },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let output = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => { output += chunk; });
  child.stderr.setEncoding('utf8').on('data', (chunk) => { output += chunk; });

  return {
    child,
    get output() { return output; },
    exited: new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => resolve({ code, signal }));
    }),
  };
}

test('does not listen when the initial database connection fails', async (t) => {
  const server = launchServer({
    port: 5014,
    mongoUri: 'mongodb://127.0.0.1:1/dropkey?serverSelectionTimeoutMS=250',
  });
  t.after(() => server.child.kill());

  const { code } = await server.exited;
  assert.equal(code, 1);
  assert.match(server.output, /Failed to connect to MongoDB/);
  assert.doesNotMatch(server.output, /listening on port/);
});

