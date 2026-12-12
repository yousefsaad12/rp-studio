import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createPrismaTestContext } from './helpers/prismaTestContext.mjs';
import { createApp } from '../server/app.js';

async function withApi(run) {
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
      slots: { create: [{ id: 101, startsAt: new Date('2026-12-15T09:00:00Z') }] },
    },
  });
  const server = http.createServer(createApp({ prisma: ctx.prisma }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await ctx.cleanup();
  }
}

async function request(base, method, path, headers = {}, body) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

test('health, doctors, and slots baseline endpoints', async () => {
  await withApi(async (base) => {
    const health = await request(base, 'GET', '/api/health');
    assert.equal(health.status, 200);
    assert.deepEqual(health.body, { ok: true });
    const doctors = await request(base, 'GET', '/api/doctors');
    assert.equal(doctors.status, 200);
    assert.equal(doctors.body.items.length, 1);
    const slots = await request(base, 'GET', '/api/slots?doctorId=1');
    assert.equal(slots.status, 200);
    assert.equal(slots.body.items.length, 1);
  });
});

test('patient appointments baseline endpoint', async () => {
  await withApi(async (base) => {
    const missing = await request(base, 'GET', '/api/appointments');
    assert.equal(missing.status, 401);
    const result = await request(base, 'POST', '/api/appointments', { 'X-Patient-Id': '1' }, { slotId: 101 });
    assert.equal(result.status, 201);
    const list = await request(base, 'GET', '/api/appointments', { 'X-Patient-Id': '1' });
    assert.equal(list.status, 200);
    assert.equal(list.body.items.length, 1);
  });
});
