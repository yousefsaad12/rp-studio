import { Router } from 'express';
import {
  listDoctors,
  listSlots,
  listAppointments,
  createAppointment,
} from '../controllers/clinicController.js';

const router = Router();
router.get('/doctors', listDoctors);
router.get('/slots', listSlots);
router.get('/appointments', listAppointments);
router.post('/appointments', createAppointment);
export default router;
