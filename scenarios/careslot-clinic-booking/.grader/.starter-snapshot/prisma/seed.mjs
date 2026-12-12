import 'dotenv/config';
import { createPrismaClient } from '../server/db.js';

const prisma = createPrismaClient();

await prisma.appointment.deleteMany();
await prisma.idempotencyRecord.deleteMany();
await prisma.slot.deleteMany();
await prisma.doctor.deleteMany();
await prisma.user.deleteMany();

await prisma.user.createMany({
  data: [
    { id: 1, name: 'Amina Rahman', role: 'patient' },
    { id: 2, name: 'Lucas Chen', role: 'patient' },
  ],
});

await prisma.doctor.create({
  data: {
    id: 1,
    name: 'Dr. Maya Patel',
    specialty: 'Cardiology',
    slots: {
      create: [
        { id: 101, startsAt: new Date('2026-12-15T09:00:00.000Z') },
        { id: 102, startsAt: new Date('2026-12-15T10:30:00.000Z') },
      ],
    },
  },
});

await prisma.doctor.create({
  data: {
    id: 2,
    name: 'Dr. Omar Haddad',
    specialty: 'Dermatology',
    slots: {
      create: [
        { id: 201, startsAt: new Date('2026-12-16T11:00:00.000Z') },
        { id: 202, startsAt: new Date('2026-12-16T14:00:00.000Z') },
      ],
    },
  },
});

await prisma.$disconnect();
