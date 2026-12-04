import { config } from '../config/env.js';
import { runCleanupBatch } from '../services/cleanupService.js';

let timer;
let running = false;

async function tick() {
  if (running) return;
  running = true;
  try { await runCleanupBatch(); }
  catch (error) { console.error(JSON.stringify({ event: 'share.cleanup.worker_error', errorName: error?.name ?? 'Error', at: new Date().toISOString() })); }
  finally { running = false; }
}

export function startExpirationWorker() {
  if (timer) return;
  timer = setInterval(tick, config.cleanupIntervalMinutes * 60_000);
  timer.unref?.();
  void tick();
}

export function stopExpirationWorker() {
  if (timer) clearInterval(timer);
  timer = undefined;
  return running ? new Promise((resolve) => {
    const wait = () => running ? setTimeout(wait, 10) : resolve();
    wait();
  }) : Promise.resolve();
}
