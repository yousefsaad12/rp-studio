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

test('a valid patient can reserve an available slot', async () => {
  const result = await post(101);
  assert.equal(result.status, 201);
  assert.equal(result.body.appointment.slotId, 101);
  assert.equal((await ctx.prisma.slot.findUnique({ where: { id: 101 } })).status, 'booked');
});

test('missing and unknown patients are unauthorized', async () => {
  assert.deepEqual(await post(101, ''), { status: 401, body: { error: 'UNAUTHORIZED' } });
  assert.deepEqual(await post(101, '99'), { status: 401, body: { error: 'UNAUTHORIZED' } });
});

test('invalid and unknown slot ids return invalid slot', async () => {
  assert.deepEqual(await post(undefined), { status: 400, body: { error: 'INVALID_SLOT' } });
  assert.deepEqual(await post(1.5), { status: 400, body: { error: 'INVALID_SLOT' } });
  assert.deepEqual(await post(999), { status: 400, body: { error: 'INVALID_SLOT' } });
});

test('concurrent requests reserve a slot exactly once', async () => {
  const requests = [
    post(102, '1'),
    post(102, '2'),
    post(102, '1'),
    post(102, '2'),
    post(102, '1'),
    post(102, '2'),
    post(102, '1'),
    post(102, '2'),
  ];
  const results = await Promise.all(requests);
  const statuses = results.map((result) => result.status).sort();
  assert.equal(statuses.filter((status) => status === 201).length, 1);
  assert.ok(statuses.slice(1).every((status) => status === 409));
  assert.equal(await ctx.prisma.appointment.count({ where: { slotId: 102 } }), 1);
  assert.equal((await ctx.prisma.slot.findUnique({ where: { id: 102 } })).status, 'booked');
});
