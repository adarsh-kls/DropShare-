import { getDatabaseStatus } from '../config/database.js';

export function getHealth(req, res) {
  const databaseStatus = getDatabaseStatus();
  const healthy = databaseStatus === 'connected';
  res.status(healthy ? 200 : 503).json({
    success: healthy,
    message: 'DropShare API is running',
    application: 'DropShare',
    database: { status: databaseStatus },
    timestamp: new Date().toISOString(),
  });
}
