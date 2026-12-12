import { HttpError } from '../middlewares/errorHandler.js';

export async function getDoctors(prisma) {
  return prisma.doctor.findMany({ orderBy: { id: 'asc' } });
}

export async function getSlots(prisma, doctorId) {
  return prisma.slot.findMany({
    where: doctorId ? { doctorId } : undefined,
    orderBy: { startsAt: 'asc' },
  });
}

export async function getAppointments(prisma, patientHeader) {
  if (!patientHeader) throw new HttpError(401, 'UNAUTHORIZED');
  const patientId = Number(patientHeader);
  if (!await prisma.user.findUnique({ where: { id: patientId } })) {
    throw new HttpError(401, 'UNAUTHORIZED');
  }
  return prisma.appointment.findMany({
    where: { patientId },
    include: { slot: { include: { doctor: true } } },
    orderBy: { createdAt: 'asc' },
  });
}

export async function reserveAppointment(prisma, patientHeader, slotId, key, payloadHash) {
  if (!patientHeader) throw new HttpError(401, 'UNAUTHORIZED');
  const patientId = Number(patientHeader);
  if (!await prisma.user.findUnique({ where: { id: patientId } })) {
    throw new HttpError(401, 'UNAUTHORIZED');
  }

  if (!Number.isInteger(slotId) || slotId <= 0) {
    throw new HttpError(400, 'INVALID_SLOT');
  }
  const slot = await prisma.slot.findUnique({ where: { id: slotId } });
  if (!slot) throw new HttpError(400, 'INVALID_SLOT');
  const appointment = await prisma.appointment.create({
    data: { patientId, slotId, status: 'confirmed' },
    include: { slot: { include: { doctor: true } } },
  });
  await prisma.slot.update({ where: { id: slotId }, data: { status: 'booked' } });
  return { status: 201, body: { appointment } };
}
