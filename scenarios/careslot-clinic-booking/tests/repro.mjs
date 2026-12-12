import http from 'node:http';
import assert from 'node:assert/strict';
import { createPrismaTestContext } from './helpers/prismaTestContext.mjs';
import { createApp } from '../server/app.js';

const ctx = await createPrismaTestContext();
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

const server = http.createServer(createApp({ prisma: ctx.prisma }));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

async function post(patientId, body, key) {
  const response = await fetch(`${base}/api/appointments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Patient-Id': String(patientId),
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

const key = 'booking-retry-101';
const first = await post(1, { slotId: 101 }, key);
const retry = await post(1, { slotId: 101 }, key);
const conflict = await post(2, { slotId: 101 }, 'other-patient-101');
console.log(`[BUG] idempotent retry: first=${first.status}, retry=${retry.status}, other=${conflict.status}`);

const [p1, p2] = await Promise.all([
  post(1, { slotId: 102 }, 'concurrent-key-a'),
  post(2, { slotId: 102 }, 'concurrent-key-b'),
]);
console.log(`[BUG] atomic slot race: winner_statuses=${p1.status}/${p2.status}`);

await new Promise((resolve) => server.close(resolve));
await ctx.cleanup();
