# Repo-Based Assessment Practice Pipeline

A self-calibrating Antigravity skill pipeline for generating, solving, resetting, and reviewing realistic **60-minute repo-based backend coding assessments** inside a **complete full-stack app** (pre-built **React + Vite** UI + **Node.js / Express** + **Prisma ORM + SQLite**).

## Pipeline Skills (`.agents/skills/`)

| Stage | Skill | Purpose |
| :---: | :--- | :--- |
| **0** | `assessment-pipeline` | **Single entrypoint** — orchestrates Stages 1 → 2 → 3 end-to-end with all calibration gates. |
| **1** | `assessment-architect` | Reads `scenarios/progress.json` (adaptive history) and designs `blueprint.json`, `README.md` (project info + `repro` guide), and `task.md` (backend tasks). |
| **2** | `assessment-scaffolder` | Scaffolds `server/` (`Express` or `Pure node:http` + `Prisma ORM + SQLite`), `client/` (pre-built `React + Vite` UI wired to the API), `tests/repro.mjs`, `tests/baseline.test.mjs`, and starter snapshot. |
| **3** | `assessment-grader` | Builds `.grader/task-*.test.mjs`, runs Phase A (starter fails) + Phase B (100/100 reference proof + snapshot reset), and seals test checksums. |
| **4** | `assessment-reviewer` | Runs `npm run test:grade`, `npm run repro`, and line-level `npm run diff`, delivers an interviewer-style debrief, and updates `scenarios/progress.json`. |

## What Every Generated Scenario Contains (`scenarios/<scenario-slug>/`)

- **`README.md`**: Project overview, architecture (`server/` + `client/`), Prisma schema and SQLite migrations, endpoints, and instructions for **`npm run repro`** so you can see and measure the real problem (slow queries, race conditions, broken transactions) right away.
- **`task.md`**: The backend tasks, API/DB contracts, edge cases, and scoring weights to solve in `server/`.
- **`server/`**: Backend starter codebase (`Express` or `Pure node:http` + Prisma Client backed by SQLite).
- **`prisma/`**: Prisma schema and migrations used by the app and isolated grading databases.
- **`client/`**: Pre-built **React (Vite)** frontend wired to `/api/*` so you can run `npm run dev` (`http://localhost:5173`) and see the entire project and pipeline working visually.
- **`tests/`**: `baseline.test.mjs` (existing happy-path smoke tests) + `repro.mjs` (live performance / bug reproduction script).

## How to Use

### Generate a New Practice Scenario
Ask in chat — `assessment-pipeline` handles Stages 1–3 automatically. New scenarios default to **low-end mid-level** difficulty:
- *"Surprise me with a random 60-min backend scenario."*
- *"Generate a 60-min mid-level **Express + Prisma + SQLite** e-commerce assessment with a transaction task and an authorization bug."*
- *"Generate a 60-min mid-level **Pure Node.js + Prisma + SQLite** movie app assessment with moderation and rate limiting."*

### Run, Measure, Grade, or Reset a Scenario
```bash
cd scenarios/<scenario-slug>
npm install
npm run db:setup       # Apply Prisma migrations and seed the local SQLite database
npm run test:baseline   # Passes 100% out of the box
npm run repro           # See the live latency / bug symptoms before & after your fix
npm run dev             # Launch Backend (3001) + React UI (http://localhost:5173)
npm run test:grade      # Run weighted grading suite (with timeouts & elapsed timer)
npm run diff            # View modified files + unified line-by-line code diff
npm run reset           # Restore server/ & client/ back to original starter state
```

### Review Your Attempt
Whenever you finish, ask:
- *"Review my solution in `scenarios/<scenario-slug>`."*
