import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import http from 'node:http';
import { createApp } from '../server/app.js';
import { createDb } from '../server/db.js';
import { createClock } from '../server/clock.js';

let db;
let server;
let baseUrl;

beforeEach(async () => {
  db = createDb();
  const insert = db.prepare(
    'INSERT INTO tools (name, category, location, condition) VALUES (?, ?, ?, ?)',
  );
  db.exec('BEGIN');
  try {
    for (let index = 0; index < 20000; index += 1) {
      insert.run(
        `Workshop Tool ${String(index).padStart(5, '0')}`,
        index % 4 === 0 ? 'woodworking' : 'metalworking',
        'Bulk storage',
        'Good',
      );
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  server = http.createServer(createApp({ db, clock: createClock() }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
  db?.close();
});

test('category results are exact and ordered by name then id', async () => {
  const response = await fetch(`${baseUrl}/api/tools?category=woodworking`);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.total, 5003);
  assert.ok(body.items.every((tool) => tool.category === 'woodworking'));
  const expected = [...body.items].sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
  assert.deepEqual(body.items, expected);
});

test('an empty category returns an empty result', async () => {
  const response = await fetch(`${baseUrl}/api/tools?category=ceramics`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { items: [], total: 0 });
});

test('the category filter and ordering use an index without scanning the table', () => {
  const plan = db.prepare(`
    EXPLAIN QUERY PLAN
    SELECT id, name, category, location, condition
    FROM tools
    WHERE category = ?
    ORDER BY name ASC, id ASC
  `).all('woodworking');
  const details = plan.map((row) => row.detail).join(' ');
  assert.match(details, /SEARCH tools/i);
  assert.match(details, /USING (COVERING )?INDEX/i);
  assert.doesNotMatch(details, /SCAN tools/i);
});
