# BenchMate: Community Workshop Booking

BenchMate helps members of a community workshop browse shared equipment and reserve tools for upcoming projects. The React interface talks to a Node.js and SQLite API, showing the inventory, member reservations, and live request results.

> **Assessment Tasks:** See [task.md](./task.md) for the two backend tasks, their API contracts, and scoring (60 minutes).

## Architecture & Folder Layout

- **`server/` (Your Focus):** Node.js + Express API with built-in SQLite (`node:sqlite`), listening on `http://localhost:3001`.
  - `server/app.js` creates the Express app and mounts the API routers.
  - `server/db.js` initializes the SQLite schema and sample workshop data.
  - `server/routes/` maps API paths to controllers.
  - `server/controllers/` handles HTTP inputs and responses.
  - `server/services/` contains reservation and inventory queries.
  - `server/middlewares/` contains shared request handling.
- **`client/` (Pre-Built UI):** React + Vite dashboard on `http://localhost:5173`, connected to the API.
- **`tests/`:** Baseline API tests and a runnable performance/behavior diagnostic.

## Database Schema & API Reference

The SQLite database contains:

- `users`: `id`, `name`
- `tools`: `id`, `name`, `category`, `location`, `condition`
- `reservations`: `id`, `tool_id`, `user_id`, `start_date`, `end_date`, `status`, `created_at`

### Endpoints

| Method & endpoint | Inputs | Success | Errors |
| --- | --- | --- | --- |
| `GET /api/health` | None | `200` `{ ok: true }` | — |
| `GET /api/tools` | Optional `category` query | `200` `{ items, total }` | — |
| `GET /api/reservations` | Optional `X-User-Id` header | `200` `{ items }` | — |
| `POST /api/reservations` | `X-User-Id`; JSON `{ toolId, startDate, endDate }` | `201` `{ reservation }` | `400`, `401`, `404` |
| `PATCH /api/reservations/:id/cancel` | `X-User-Id` | `200` `{ reservation }` | `401`, `404`, `409` |

#### `GET /api/health`

Returns `200` with `{ "ok": true }`.

#### `GET /api/tools?category=woodworking`

The category is optional. Returns `200` with `{ "items": [...], "total": 2 }`. Each tool has `id`, `name`, `category`, `location`, and `condition`.

#### `GET /api/reservations`

Returns `200` with `{ "items": [...] }`. Each reservation includes `id`, `toolId`, `toolName`, `userId`, `userName`, `startDate`, `endDate`, `status`, and `createdAt`. When `X-User-Id` is supplied, results are scoped to that member.

#### `POST /api/reservations`

Send `X-User-Id` and a JSON body such as:

```json
{
  "toolId": 1,
  "startDate": "2026-12-15",
  "endDate": "2026-12-16"
}
```

Creates an active reservation and returns `201` with `{ "reservation": { ... } }`. Invalid input returns `400`; a missing or unknown member returns `401`; an unknown tool returns `404`.

#### `PATCH /api/reservations/:id/cancel`

Send `X-User-Id` to cancel the member's active reservation. The endpoint returns `200` with `{ "reservation": { ... } }`. The cancellation ownership issue and exact error contracts are described in [task.md](./task.md).

## Getting Started

```bash
npm install
npm run test:baseline
npm run dev
```

The backend listens on port `3001`; the React interface is available at `http://localhost:5173`.

## See the Current Issues (`npm run repro`)

Run:

```bash
npm run repro
```

The diagnostic seeds a larger tool catalog, reports the category-query plan and elapsed time, then tries to cancel a member's reservation as a different member. It exits successfully after reporting the observed behavior so you can compare before and after your fixes.

## Commands Reference

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the API and React UI |
| `npm run repro` | Reproduce the query and ownership issues |
| `npm run test:baseline` | Run existing endpoint smoke tests |
| `npm run test:grade` | Run automated assessment grading |
| `npm run diff` | Inspect changes from the starter |
| `npm run reset` | Restore the original starter files |
