import { getDb } from '../db.js';
import { getClock } from '../clock.js';
import { HttpError } from '../middlewares/errorHandler.js';

function reservationById(id) {
  return getDb().prepare(`
    SELECT r.id, r.tool_id AS toolId, t.name AS toolName,
      r.user_id AS userId, u.name AS userName, r.start_date AS startDate,
      r.end_date AS endDate, r.status, r.created_at AS createdAt
    FROM reservations r
    JOIN tools t ON t.id = r.tool_id
    JOIN users u ON u.id = r.user_id
    WHERE r.id = ?
  `).get(id);
}

function reservationByIdAndUserId(id, userId) {
  return getDb().prepare(`
    SELECT r.id, r.tool_id AS toolId, t.name AS toolName,
      r.user_id AS userId, u.name AS userName, r.start_date AS startDate,
      r.end_date AS endDate, r.status, r.created_at AS createdAt
    FROM reservations r
    JOIN tools t ON t.id = r.tool_id
    JOIN users u ON u.id = r.user_id
    WHERE r.id = ? AND r.user_id = ?
  `).get(id, userId);
}

function parseMemberId(header) {
  const userId = Number(header);
  if (!header || !Number.isInteger(userId) || !getDb().prepare('SELECT id FROM users WHERE id = ?').get(userId)) {
    throw new HttpError(401, 'UNAUTHORIZED');
  }
  return userId;
}

export async function listReservations(userHeader) {
  const db = getDb();
  if (!userHeader) {
    return db.prepare(`
      SELECT r.id, r.tool_id AS toolId, t.name AS toolName,
        r.user_id AS userId, u.name AS userName, r.start_date AS startDate,
        r.end_date AS endDate, r.status, r.created_at AS createdAt
      FROM reservations r
      JOIN tools t ON t.id = r.tool_id
      JOIN users u ON u.id = r.user_id
      ORDER BY r.id DESC
    `).all();
  }
  const userId = parseMemberId(userHeader);
  return db.prepare(`
    SELECT r.id, r.tool_id AS toolId, t.name AS toolName,
      r.user_id AS userId, u.name AS userName, r.start_date AS startDate,
      r.end_date AS endDate, r.status, r.created_at AS createdAt
    FROM reservations r
    JOIN tools t ON t.id = r.tool_id
    JOIN users u ON u.id = r.user_id
    WHERE r.user_id = ?
    ORDER BY r.id DESC
  `).all(userId);
}

export async function createReservation(userHeader, input = {}) {
  const userId = parseMemberId(userHeader);
  const toolId = Number(input.toolId);
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  if (
    !Number.isInteger(toolId) ||
    !datePattern.test(input.startDate || '') ||
    !datePattern.test(input.endDate || '') ||
    input.endDate <= input.startDate
  ) {
    throw new HttpError(400, 'INVALID_RESERVATION');
  }

  const db = getDb();
  if (!db.prepare('SELECT id FROM tools WHERE id = ?').get(toolId)) {
    throw new HttpError(404, 'TOOL_NOT_FOUND');
  }
  const result = db.prepare(`
    INSERT INTO reservations (tool_id, user_id, start_date, end_date, status, created_at)
    VALUES (?, ?, ?, ?, 'active', ?)
  `).run(toolId, userId, input.startDate, input.endDate, new Date(getClock().now()).toISOString());
  return reservationById(Number(result.lastInsertRowid));
}

export async function cancelReservation(id, userHeader) {
  const userId = parseMemberId(userHeader);

  const reservationId = Number(id);
  const db = getDb();
  const reservation = Number.isInteger(reservationId) ? reservationByIdAndUserId(reservationId, userId) : null;
  if (!reservation) {
    throw new HttpError(404, 'RESERVATION_NOT_FOUND');
  }
  if (reservation.status !== 'active') {
    throw new HttpError(409, 'RESERVATION_NOT_ACTIVE');
  }
  if (reservation.userId !== userId) {
    throw new HttpError(404, 'RESERVATION_NOT_FOUND');
  }
  db.prepare("UPDATE reservations SET status = 'cancelled' WHERE id = ?").run(reservationId);
  return reservationById(reservationId);
}
