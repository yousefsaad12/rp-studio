# RP Studio

A multi-stack **repo-based backend coding assessment platform** and self-calibrating scenario generation pipeline.

RP Studio combines an AI-assisted authoring pipeline (`.agents/skills/`) that generates realistic, time-boxed **60-minute full-stack scenarios** (**React + Vite** UI + **SQLite** + choice of **Express**, **NestJS**, **Node `node:http`**, **.NET**, or **Go**) with a pnpm monorepo (`@rp-studio/shared`, `@rp-studio/cli`, and upcoming `api/` & `web/`) for packaging scenarios into downloadable Docker images, running live-editable local workspaces, and grading deterministically.

---

## Architecture Overview

```text
[Authoring]   1. Generate & calibrate scenario (.agents/skills/ pipeline: stack + SQLite + React UI)
              2. Package into downloadable Docker image (`rp-studio pack` -> build & push image + manifest)

[Developer]   3. Choose scenario + stack (`express` | `nestjs` | `node-http` | `dotnet` | `go`)
              4. Download image & starter workspace (`rp-studio pull <slug> --stack=<stack>`)
              5. Run locally & edit directly (`rp-studio up` -> bind mount + hot reload + React UI)
              6. Solve & grade locally (`rp-studio repro` -> `rp-studio test` -> `rp-studio report`)
              7. Sync score & XP online (`rp-studio login` -> `rp-studio submit`)  [Milestone 2]
```

### Supported Backend Stacks

| Profile | Runtime | Framework | ORM / DB Layer | Default Test Runner | Database |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `express` | `node` | `express` | `prisma` | `node:test` *(also `vitest`, `jest`)* | `sqlite` |
| `nestjs` | `node` | `nestjs` | `prisma` | `jest` *(also `vitest`)* | `sqlite` |
| `node-http` | `node` | `node-http` | `prisma` | `node:test` *(also `vitest`, `jest`)* | `sqlite` |
| `dotnet` | `dotnet` | `dotnet` | `ef-core` | `dotnet-test` | `sqlite` |
| `go` | `go` | `net-http`, `chi`, `gin` | `sqlc`, `gorm`, `database-sql` | `go-test` | `sqlite` |

---

## Repository Structure

```text
rp-studio/
├── shared/           # @rp-studio/shared — Pure TS + Zod assessment manifest contract & stack matrix (DONE)
├── cli/              # @rp-studio/cli — Packaging, Docker runtime & local grading CLI (IN PROGRESS — spec ready)
├── api/              # NestJS + Prisma + PostgreSQL platform API (Planned — Milestone 2)
├── web/              # Minimal web dashboard (Planned — Milestone 2)
├── scenarios/        # Generated full-stack practice scenarios
├── .agents/skills/   # Authoring, scaffolding, grading & review skill pipeline
├── ROADMAP.md        # Detailed milestone & block-by-block engineering roadmap
├── package.json      # Root pnpm workspace manifest (pnpm@12.30.1)
└── pnpm-workspace.yaml
```

### What's Built So Far

- **`@rp-studio/shared`** ([`shared/SPEC.md`](./shared/SPEC.md)) — **Done**
  - Strict Zod schemas for `assessment.yaml` (`core`, `stack`, `assessment`) with zero filesystem/network I/O.
  - 5-profile multi-stack compatibility matrix, `testRunner` auto-inference, `deriveStackProfile()`, and `buildImageRef()` (`<registry>/<slug>:<profile>-<version>`).
  - Strict YAML parser (`parseAssessmentYaml` / `safeParseAssessmentYaml`) with cross-field validation.
  - Full Vitest suite (**32/32 tests passing**) covering valid fixtures for all 5 stacks and 4 invalid failure cases, plus clean ESM `dist/` build.
- **`@rp-studio/cli`** ([`cli/SPEC.md`](./cli/SPEC.md)) — **In Progress (Block 2)**
  - Architecture decisions and CLI contract locked for `rp-studio pack` (per-profile `Dockerfile`, `.dockerignore`, and `docker-compose.yml` stamper + Docker build runner).
- **Authoring Skill Pipeline (`.agents/skills/`)** — **Ready**
  - End-to-end scenario generation, scaffolding, automated grading verification, and code review skills.

---

## Roadmap & Progress

Full block specifications, dependencies, and milestone gates live in [`ROADMAP.md`](./ROADMAP.md).

### Milestone 1 — Local Multi-Stack Scenario, Image Packaging & CLI Grader
- [x] **Block 1:** Assessment contract & multi-stack schema (`@rp-studio/shared`) — **DONE**
- [ ] **Block 2:** Scenario packaging & image builder (`rp-studio pack`) — **IN PROGRESS** *(spec locked in [`cli/SPEC.md`](./cli/SPEC.md); implementation Steps 1–5 next)*
- [ ] **Block 3:** CLI skeleton & scenario info (`rp-studio info`)
- [ ] **Block 4:** Image & workspace fetcher (`rp-studio pull`) + `diff` / `reset`
- [ ] **Block 5:** Docker runtime manager (`up`, `down`, `repro`)
- [ ] **Block 6:** Multi-runner local grader & timeout capture (`rp-studio test`)
- [ ] **Block 7:** Scorecard, hints & debrief (`report`, `hint`, `debrief`)
- [ ] **Block 8:** Cross-platform CLI release & blind beta

### Milestone 2 — Online Score / XP Sync, Stack Catalog & Web Dashboard
- [ ] **Block 9:** NestJS platform API & Postgres schema
- [ ] **Block 10:** Auth & CLI login (`rp-studio login`)
- [ ] **Block 11:** Scenario & image catalog API (`GET /assessments`)
- [ ] **Block 12:** Online score submission & idempotent XP (`rp-studio submit`)
- [ ] **Block 13:** Minimal web dashboard

### Milestone 3 — Post-MVP: Hosted Anti-Cheat Judging & Postgres Concurrency Scenarios
- [ ] **Block 14:** PostgreSQL concurrency scenario support
- [ ] **Block 15:** Private image registry & candidate image push (`rp-studio submit --verified`)
- [ ] **Block 16:** Compose security validator & BullMQ queue
- [ ] **Block 17:** Isolated gVisor (`runsc`) judge worker

---

## Development (Monorepo)

Requires **Node.js 22+** and **pnpm** (`pnpm@12.30.1`).

```bash
# Install workspace dependencies
pnpm install

# Build and test @rp-studio/shared
pnpm --filter @rp-studio/shared build
pnpm --filter @rp-studio/shared test
```

---

## Scenario Authoring Pipeline (`.agents/skills/`)

| Stage | Skill | Purpose |
| :---: | :--- | :--- |
| **0** | `assessment-pipeline` | **Single entrypoint** — orchestrates Stages 1 → 2 → 3 end-to-end with all calibration gates. |
| **1** | `assessment-architect` | Reads `scenarios/progress.json` (adaptive history) and designs `blueprint.json`, `README.md` (project info + `repro` guide), and `task.md` (backend tasks). |
| **2** | `assessment-scaffolder` | Scaffolds `server/` (selected backend stack + SQLite), `client/` (pre-built `React + Vite` UI wired to the API), `tests/repro.mjs`, `tests/baseline.test.mjs`, and starter snapshot. |
| **3** | `assessment-grader` | Builds `.grader/task-*.test.mjs`, runs Phase A (starter fails) + Phase B (100/100 reference proof + snapshot reset), and seals test checksums. |
| **4** | `assessment-reviewer` | Runs `npm run test:grade`, `npm run repro`, and line-level `npm run diff`, delivers an interviewer-style debrief, and updates `scenarios/progress.json`. |

### What Every Generated Scenario Contains (`scenarios/<scenario-slug>/`)

- **`README.md`**: Project overview, architecture (`server/` + `client/`), DB schema/migrations, endpoints, and instructions for **`npm run repro`** to observe the real problem (slow queries, race conditions, broken transactions) immediately.
- **`task.md`**: Backend tasks, API/DB contracts, edge cases, and scoring weights to solve in `server/`.
- **`server/`**: Backend starter codebase wired to SQLite.
- **`client/`**: Pre-built **React (Vite)** frontend wired to `/api/*` (`http://localhost:5173`).
- **`tests/`**: `baseline.test.mjs` (passing happy-path smoke tests) + `repro.mjs` (live performance / bug reproduction script).

### Using the Authoring Pipeline

Ask in chat — `assessment-pipeline` handles Stages 1–3 automatically (defaults to **low-end mid-level** difficulty):
- *"Surprise me with a random 60-min backend scenario."*
- *"Generate a 60-min mid-level Express + Prisma + SQLite e-commerce assessment with a transaction task and an authorization bug."*
- *"Generate a 60-min mid-level Pure Node.js + Prisma + SQLite movie app assessment with moderation and rate limiting."*

Run, measure, grade, or reset a generated scenario directly:
```bash
cd scenarios/<scenario-slug>
npm install
npm run db:setup       # Apply migrations and seed the local SQLite database
npm run test:baseline  # Passes 100% out of the box
npm run repro          # See the live latency / bug symptoms before & after your fix
npm run dev            # Launch Backend (3001) + React UI (http://localhost:5173)
npm run test:grade     # Run weighted grading suite (with timeouts & elapsed timer)
npm run diff           # View modified files + unified line-by-line code diff
npm run reset          # Restore server/ & client/ back to original starter state
```

When finished, ask: *"Review my solution in `scenarios/<scenario-slug>`."*
