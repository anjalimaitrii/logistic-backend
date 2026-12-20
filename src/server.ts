import './loadEnv.js';
import { createServer } from 'http';
import app from './app.js';
import connectDB from './config/db.js';
import { initSocket } from './socket.js';
import { startNightAlertCron } from './services/nightAlertService.js';
import { startTrakzeeSyncCron } from './services/trakzeeSync.js';
import { startWeeklyBackupCron } from './services/weeklyBackup.js';

// Login tokens are signed with this key; there is no built-in fallback.
if (!process.env.JWT_SECRET) {
  console.error('[startup] JWT_SECRET is not set. Refusing to start.');
  process.exit(1);
}

connectDB();

const PORT = process.env.PORT || 5000;

const httpServer = createServer(app);
initSocket(httpServer);

httpServer.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  startNightAlertCron();
  startTrakzeeSyncCron();
  startWeeklyBackupCron();
});
