import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createPrismaClient } from './db.js';
import { createApp } from './app.js';

const PORT = Number(process.env.PORT) || 3001;
const dataDir = path.resolve(process.cwd(), 'data');
fs.mkdirSync(dataDir, { recursive: true });

const prisma = createPrismaClient();
await prisma.$connect();
const app = createApp({ prisma });
const server = http.createServer(app);

server.listen(PORT, () => {
  console.log(`CareSlot: Clinic Appointment Booking API listening on http://localhost:${PORT}`);
});

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;

  const forceTimer = setTimeout(() => {
    server.closeAllConnections?.();
  }, 500);
  forceTimer.unref?.();

  server.close(async () => {
    clearTimeout(forceTimer);
    try {
      await prisma.$disconnect();
    } catch (error) {
      console.error('Failed to disconnect Prisma Client cleanly:', error);
      process.exitCode = 1;
    }
  });
  server.closeIdleConnections?.();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
