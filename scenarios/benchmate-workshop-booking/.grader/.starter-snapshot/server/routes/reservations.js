import { Router } from 'express';
import {
  cancelReservation,
  createReservation,
  listReservations,
} from '../controllers/reservationController.js';

const router = Router();
router.get('/', listReservations);
router.post('/', createReservation);
router.patch('/:id/cancel', cancelReservation);

export default router;
