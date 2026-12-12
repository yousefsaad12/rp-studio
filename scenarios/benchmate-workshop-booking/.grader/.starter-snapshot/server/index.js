import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createDb } from './db.js';
import { createApp } from './app.js';

const PORT = Number(process.env.PORT) || 3001;
const dataDir = path.resolve(process.cwd(), 'data');
fs.mkdirSync(dataDir, { recursive: true });

const db = createDb(path.join(dataDir, 'app.sqlite'));
const app = createApp({ db });
const server = http.createServer(app);

server.listen(PORT, () => {
  console.log(`BenchMate: Community Workshop Booking API listening on http://localhost:${PORT}`);
});
