# Backend Assessment Tasks — BenchMate: Community Workshop Booking

**Time Limit:** 60 minutes  
**Level:** Junior  
**Project & Repro Guide:** See [README.md](./README.md). Run `npm run dev` to use the app and `npm run repro` to observe the current issues.

All tasks are backend/database work in `server/`. The React interface is already wired to the API.

## Task 1: Speed Up Category Tool Search (50 pts)

**Problem / Symptom:**  
The workshop inventory endpoint slows down as the catalog grows. Inspect `GET /api/tools` and optimize its category-filtered query for a large catalog.

**Requirements & API/DB Contracts:**
- `GET /api/tools?category=woodworking` returns `200` with `{ items, total }`.
- Items match the exact category and are sorted by `name` ascending, then `id` ascending.
- The equivalent SQLite query must use an index for category filtering and ordering. `EXPLAIN QUERY PLAN` must show `SEARCH` using an index, not a full table scan.
- **Edge Cases:**
  - A category with no matching tools returns `200` with `{ items: [], total: 0 }`.

## Task 2: Protect Reservation Cancellation Ownership (50 pts)

**Problem / Symptom:**  
Members can currently cancel reservations belonging to other members. Restrict cancellation to the reservation owner.

**Requirements & API/DB Contracts:**
- `PATCH /api/reservations/:id/cancel` requires a valid `X-User-Id` header. A missing or unknown member returns `401` with `{ error: "UNAUTHORIZED" }`.
- The owner can cancel their active reservation and receives `200` with `{ reservation }`; the returned reservation has status `"cancelled"`.
- A reservation owned by another member, or a nonexistent reservation, returns `404` with `{ error: "RESERVATION_NOT_FOUND" }`. The reservation state must remain unchanged.
- **Edge Cases:**
  - Cancelling an already-cancelled reservation returns `409` with `{ error: "RESERVATION_NOT_ACTIVE" }`.

## Constraints & Notes

- Do not break existing endpoint behavior; `npm run test:baseline` must continue to pass.
- Do not modify files inside `.grader/` or `tests/baseline.test.mjs`.
