import {
  cancelReservation as cancel,
  createReservation as create,
  listReservations as list,
} from '../services/reservationService.js';

export async function listReservations(req, res, next) {
  try {
    const userId = req.get('X-User-Id');
    res.json({ items: await list(userId) });
  } catch (err) {
    next(err);
  }
}

export async function createReservation(req, res, next) {
  try {
    const reservation = await create(req.get('X-User-Id'), req.body);
    res.status(201).json({ reservation });
  } catch (err) {
    next(err);
  }
}

export async function cancelReservation(req, res, next) {
  try {
    const reservation = await cancel(req.params.id, req.get('X-User-Id'));
    res.json({ reservation });
  } catch (err) {
    next(err);
  }
}
