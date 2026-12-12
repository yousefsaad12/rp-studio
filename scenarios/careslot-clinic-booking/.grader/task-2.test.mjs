import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import http from 'node:http';
import { createPrismaTestContext } from '../tests/helpers/prismaTestContext.mjs';
import { createApp } from '../server/app.js';
import { createClock } from '../server/clock.js';

let ctx;
let server;
let baseUrl;

beforeEach(async () => {
  ctx = await createPrismaTestContext();
  await ctx.prisma.user.createMany({
    data: [
      { id: 1, name: 'Amina Rahman', role: 'patient' },
      { id: 2, name: 'Lucas Chen', role: 'patient' },
    ],
  });
  await ctx.prisma.doctor.create({
    data: {
      id: 1,
      name: 'Dr. Maya Patel',
      specialty: 'Cardiology',
      slots: {
        create: [
          { id: 101, startsAt: new Date('2026-12-15T09:00:00Z') },
          { id: 102, startsAt: new Date('2026-12-15T10:30:00Z') },
        ],
      },
    },
  });
  server = http.createServer(createApp({ prisma: ctx.prisma, clock: createClock() }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
  await ctx?.cleanup();
});

async function post(slotId, patientId = '1', key) {
  const response = await fetch(`${baseUrl}/api/appointments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Patient-Id': patientId,
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    body: JSON.stringify({ slotId }),
  });
  return { status: response.status, body: await response.json() };
}

test('a valid idempotency key is replayed after success', async () => {
  const first = await post(101, '1', 'care-slot-key-101');
  const replay = await post(101, '1', 'care-slot-key-101');
  assert.equal(first.status, 201);
  assert.deepEqual(replay, first);
  assert.equal(await ctx.prisma.appointment.count({ where: { slotId: 101 } }), 1);
});

test('changing payload under the same key is a conflict', async () => {
  assert.equal((await post(101, '1', 'care-slot-key-102')).status, 201);
  const conflict = await post(102, '1', 'care-slot-key-102');
  assert.deepEqual(conflict, { status: 409, body: { error: 'IDEMPOTENCY_CONFLICT' } });
});

test('invalid key format returns bad request', async () => {
  assert.deepEqual(await post(101, '1', 'short'), {
    status: 400,
    body: { error: 'INVALID_IDEMPOTENCY_KEY' },
  });
});

test('missing key remains a normal request', async () => {
  assert.equal((await post(101, '1')).status, 201);
});

test('idempotency records do not leak across patients', async () => {
  assert.equal((await post(101, '1', 'shared-patient-key')).status, 201);
  const other = await post(101, '2', 'shared-patient-key');
  assert.equal(other.status, 409);
  assert.equal(other.body.error, 'SLOT_NOT_AVAILABLE');
});
