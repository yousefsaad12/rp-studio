# CareSlot: Clinic Appointment Booking

CareSlot is a clinic appointment dashboard where patients browse doctors, select a time slot, and create appointments. The React UI communicates with a Node.js, Express, Prisma, and SQLite API and exposes live request status and latency.

> **Assessment Tasks:** Open [task.md](./task.md) for the two backend tasks, API contracts, and scoring weights (60 minutes).

## Architecture & Folder Layout

- **`server/` (Your Focus):** Node.js + Express + Prisma Client + SQLite.
  - `server/app.js` creates the injected Express app and mounts API routers.
  - `server/db.js` creates the Prisma SQLite client.
  - `server/routes/` maps paths and middleware to controllers.
  - `server/controllers/` parses HTTP inputs and calls services.
  - `server/services/` owns booking, idempotency, and database logic.
  - `server/middlewares/` contains shared error handling.
- **`client/` (Pre-Built UI):** React + Vite dashboard running on `http://localhost:5173`.
- **`tests/`:** Baseline smoke tests and a live concurrency/idempotency reproduction script.

## Database Schema & API Reference

- `users`: `id`, `name`, `role`
- `doctors`: `id`, `name`, `specialty`
- `slots`: `id`, `doctorId`, `startsAt`, `status`
- `appointments`: `id`, `patientId`, `slotId`, `status`, `createdAt`
- `idempotencyRecords`: `id`, `patientId`, `key`, `payloadHash`, `status`, `responseBody`, `createdAt`

### Existing Endpoints

| Method & endpoint | Inputs | Success | Errors |
| --- | --- | --- | --- |
| `GET /api/health` | None | `200 { ok: true }` | - |
| `GET /api/doctors` | None | `200 { items }` | - |
| `GET /api/slots` | Optional `doctorId` | `200 { items }` | - |
| `POST /api/appointments` | `X-Patient-Id`, optional `Idempotency-Key`, JSON `{ slotId }` | `201 { appointment }` | `400`, `401`, `409` |
| `GET /api/appointments` | `X-Patient-Id` | `200 { items }` | `401` |

## Getting Started

```bash
npm install
npm run db:setup
npm run test:baseline
npm run dev
```

The API uses port `3001`; the React UI uses `http://localhost:5173`.

## See the Real Problems Live (`npm run repro`)

```bash
npm run repro
```

The diagnostic starts an isolated API, launches concurrent requests for one slot, and retries an appointment with an idempotency key. It reports observed success/409 behavior and exits successfully.

## Commands Reference

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start API and React UI |
| `npm run repro` | Run live concurrency/idempotency benchmark |
| `npm run test:baseline` | Run baseline API tests |
| `npm run test:grade` | Run grading suite |
| `npm run diff` | View changes from starter |
| `npm run reset` | Restore starter snapshot |
