import http from 'node:http';
import { performance } from 'node:perf_hooks';
import { createApp } from '../server/app.js';
import { createDb } from '../server/db.js';
import { createClock } from '../server/clock.js';

const db = createDb();
const insert = db.prepare(
  'INSERT INTO tools (name, category, location, condition) VALUES (?, ?, ?, ?)',
);
const seedCount = 20000;
db.exec('BEGIN');
try {
  for (let index = 0; index < seedCount; index += 1) {
    const category = index % 4 === 0 ? 'woodworking' : 'metalworking';
    insert.run(`Workshop Tool ${String(index).padStart(5, '0')}`, category, 'Bulk storage', 'Good');
  }
  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  throw error;
}

const plan = db.prepare(`
  EXPLAIN QUERY PLAN
  SELECT id, name, category, location, condition
  FROM tools WHERE category = ? ORDER BY name ASC, id ASC
`).all('woodworking');
const planDetails = plan.map((row) => row.detail).join(' | ');
console.log('[QUERY PLAN]', planDetails);

const app = createApp({ db, clock: createClock() });
const server = http.createServer(app);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

try {
  const queryStarted = performance.now();
  const toolsResponse = await fetch(`${baseUrl}/api/tools?category=woodworking`);
  const tools = await toolsResponse.json();
  const queryElapsed = (performance.now() - queryStarted).toFixed(1);
  const usesIndex = /SEARCH tools.*USING (COVERING )?INDEX/i.test(planDetails);
  console.log(
    `${usesIndex ? '[OK]' : '[SLOW]'} Category query returned ${tools.total} tools in ${queryElapsed} ms`,
  );

  const cancelResponse = await fetch(`${baseUrl}/api/reservations/1/cancel`, {
    method: 'PATCH',
    headers: { 'X-User-Id': '2' },
  });
  const cancelBody = await cancelResponse.json();
  console.log(
    cancelResponse.status === 200
      ? `[BUG] A different member cancelled reservation 1: ${JSON.stringify(cancelBody)}`
      : `[OK] Cross-member cancellation rejected with HTTP ${cancelResponse.status}`,
  );
} finally {
  await new Promise((resolve) => server.close(resolve));
  db.close();
}
