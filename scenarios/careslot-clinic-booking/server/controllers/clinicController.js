import crypto from 'node:crypto';
import { HttpError } from '../middlewares/errorHandler.js';
import {
  getDoctors,
  getSlots,
  getAppointments,
  reserveAppointment,
} from '../services/clinicService.js';

export async function listDoctors(req, res, next) {
  try {
    res.json({ items: await getDoctors(req.app.locals.prisma) });
  } catch (err) {
    next(err);
  }
}

export async function listSlots(req, res, next) {
  try {
    const doctorId = req.query.doctorId ? Number(req.query.doctorId) : undefined;
    res.json({ items: await getSlots(req.app.locals.prisma, doctorId) });
  } catch (err) {
    next(err);
  }
}

export async function listAppointments(req, res, next) {
  try {
    const patientId = req.header('X-Patient-Id');
    res.json({ items: await getAppointments(req.app.locals.prisma, patientId) });
  } catch (err) {
    next(err);
  }
}

export async function createAppointment(req, res, next) {
  try {
    const patientId = req.header('X-Patient-Id');
    const key = req.header('Idempotency-Key');
    const slotId = req.body?.slotId;
    const payloadHash = crypto.createHash('sha256').update(JSON.stringify({ slotId })).digest('hex');
    const result = await reserveAppointment(req.app.locals.prisma, patientId, slotId, key, payloadHash);
    res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
}
