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

async function cancel(id, userId) {
  const headers = userId ? { 'X-User-Id': userId } : {};
  const response = await fetch(`${baseUrl}/api/reservations/${id}/cancel`, {
    method: 'PATCH',
    headers,
  });
  return { status: response.status, body: await response.json() };
}

test('missing or unknown member credentials return unauthorized', async () => {
  assert.deepEqual(await cancel(1), {
    status: 401,
    body: { error: 'UNAUTHORIZED' },
  });
  assert.deepEqual(await cancel(1, '99'), {
    status: 401,
    body: { error: 'UNAUTHORIZED' },
  });
});

test('the reservation owner can cancel an active reservation', async () => {
  const result = await cancel(1, '1');
  assert.equal(result.status, 200);
  assert.equal(result.body.reservation.status, 'cancelled');
  assert.equal(result.body.reservation.id, 1);
});

test('another member cannot cancel or change a reservation', async () => {
  const result = await cancel(1, '2');
  assert.deepEqual(result, {
    status: 404,
    body: { error: 'RESERVATION_NOT_FOUND' },
  });
  assert.equal(db.prepare('SELECT status FROM reservations WHERE id = 1').get().status, 'active');
});

test('a nonexistent reservation returns not found', async () => {
  assert.deepEqual(await cancel(999, '1'), {
    status: 404,
    body: { error: 'RESERVATION_NOT_FOUND' },
  });
});

test('a cancelled reservation cannot be cancelled again', async () => {
  db.prepare("UPDATE reservations SET status = 'cancelled' WHERE id = 1").run();
  assert.deepEqual(await cancel(1, '1'), {
    status: 409,
    body: { error: 'RESERVATION_NOT_ACTIVE' },
  });
});
