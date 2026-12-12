# Backend Assessment Tasks — CareSlot: Clinic Appointment Booking

**Time Limit:** 60 minutes  
**Level:** Mid  
**Project & Repro Guide:** See [README.md](./README.md). Run `npm run dev` to use the UI and `npm run repro` to reproduce the booking issues.

All tasks are backend/database work in `server/`.

## Task 1: Prevent Double-Booked Appointments (50 pts)

**Problem / Symptom:**  
The clinic sometimes receives multiple successful bookings for one slot. Ensure appointment creation is atomic and prevents oversell under concurrent requests.

**Requirements & API/DB Contracts:**
- `POST /api/appointments` requires `X-Patient-Id` and JSON `{ slotId }`.
- A valid patient and available integer slot creates an appointment and marks the slot `booked` in one database transaction.
- The success response is `201` with `{ appointment }`.
- Missing or unknown `X-Patient-Id` returns `401` with `{ error: "UNAUTHORIZED" }`.
- Missing, non-integer, or unknown `slotId` returns `400` with `{ error: "INVALID_SLOT" }`.
- A booked slot returns `409` with `{ error: "SLOT_NOT_AVAILABLE" }`.
- Concurrent requests for the same slot must yield exactly one `201` and one `409`.

**Edge Cases:**
- Do not create an appointment if slot reservation fails.
- Keep baseline listing endpoints working.

## Task 2: Persist Appointment Idempotency (50 pts)

**Problem / Symptom:**  
Clients retry appointment requests after network timeouts. Without persisted idempotency, retry handling can create duplicate appointments or lose the original result.

**Requirements & API/DB Contracts:**
- `Idempotency-Key` is optional. Valid keys contain 16-128 characters from `[A-Za-z0-9_-]`.
- A valid key is persisted with the patient and request payload.
- A repeated request for the same patient and key with the same payload returns the original status and original JSON body.
- A repeated request for the same patient and key with a different payload returns `409` with `{ error: "IDEMPOTENCY_CONFLICT" }`.
- An invalid key format returns `400` with `{ error: "INVALID_IDEMPOTENCY_KEY" }`.
- Idempotency records are isolated by patient.

**Edge Cases:**
- Missing key behavior remains a normal request.
- Replayed responses must not run slot reservation or insert a duplicate appointment.

## Constraints & Notes

- Do not break existing baseline endpoints.
- Use Prisma transactions for the booking write.
- Keep idempotency state in SQLite, not module memory.
- Do not modify `.grader/` or `tests/baseline.test.mjs`.
