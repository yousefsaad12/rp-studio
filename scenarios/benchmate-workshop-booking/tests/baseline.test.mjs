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
  server = http.createServer(createApp({ db, clock: createClock() }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
  db?.close();
});

async function json(path, options) {
  const response = await fetch(`${baseUrl}${path}`, options);
  return { status: response.status, body: await response.json() };
}

test('health endpoint responds', async () => {
  assert.deepEqual(await json('/api/health'), { status: 200, body: { ok: true } });
});

test('tools can be listed and filtered', async () => {
  const result = await json('/api/tools?category=woodworking');
  assert.equal(result.status, 200);
  assert.equal(result.body.total, 3);
  assert.ok(result.body.items.every((tool) => tool.category === 'woodworking'));
});

test('reservations can be listed', async () => {
  const result = await json('/api/reservations');
  assert.equal(result.status, 200);
  assert.equal(result.body.items.length, 1);
});

test('members can create and cancel their own reservation', async () => {
  const created = await json('/api/reservations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-User-Id': '2' },
    body: JSON.stringify({ toolId: 2, startDate: '2026-12-17', endDate: '2026-12-18' }),
  });
  assert.equal(created.status, 201);
  const cancelled = await json(`/api/reservations/${created.body.reservation.id}/cancel`, {
    method: 'PATCH',
    headers: { 'X-User-Id': '2' },
  });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.reservation.status, 'cancelled');
});
