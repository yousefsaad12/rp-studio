# `@rp-studio/cli` — Complete Developer & Contributor Guide

> A plain-English walkthrough of **every part of the RP Studio CLI (`rps` / `rp-studio`)** — what each command does, how the 5 internal folders work together, and what happens under the hood at every step.
>
> Looking for quick-start commands? See [README.md](./README.md).
> Looking for formal contracts, Mini-ADRs, or file maps? See [SPEC.md](./SPEC.md) and [ARCHITECTURE.md](./ARCHITECTURE.md).

---

## 1. The Big Picture — Candidate Workflow

Every RP Studio scenario is packaged as a pre-built Docker image containing a full-stack app (backend + SQLite + React UI), a bug reproduction script, baseline tests, and sealed grading tests in `.grader/`.

Here is the full local journey a developer runs with `rps`:

```mermaid
flowchart LR
  Pull["1. rps pull\nDownload image + extract\nclean starter + snapshot"]
  Info["rps info\nInspect manifest &\nstack metadata"]
  Up["2. rps up\nStart container +\npoll /api/health"]
  Repro["3. rps repro\nRun bug/perf repro\ninside container"]
  Edit["4. Edit Code Locally\nLive bind mount +\nhot reload"]
  Diff["rps diff / rps reset\nInspect changes or\nrestore clean starter"]
  Test["5. rps test\nVerify .integrity.json +\nrun suites in Docker +\nsave .last-report.json"]
  Report["6. rps report\nInstant scorecard table,\nGrade (S-F) & Codeforces\nPerformance Rating"]
  Down["7. rps down\nStop containers cleanly"]

  Pull --> Info
  Pull --> Up
  Up --> Repro
  Repro --> Edit
  Edit --> Diff
  Edit --> Test
  Test --> Report
  Report --> Down
```

---

## 2. How the Codebase Is Organized (5 Domain Folders)

All production code lives in `cli/src/` with a strict **one-way dependency rule** (no circular imports):

```text
src/index.ts  ──►  src/cli.ts  ──►  src/commands/*
                                       │
                        ┌──────────────┼──────────────┐
                        ▼              ▼              ▼
                 src/workspace/*  src/docker/*   src/grader/*
                        │              │              │
                        └──────────────┴──────────────┘
                                       ▼
                                   src/lib/*
                                       ▼
                               @rp-studio/shared
```

- **Entrypoints (`src/index.ts`, `src/cli.ts`):** Bootstraps Commander, reads the version dynamically from `package.json`, and registers all 9 commands. Tests import `createProgram()` directly so commands never call `process.exit()` and kill the test runner.
- **`src/commands/`** — Thin user-facing commands (flag parsing, orchestration, human formatting, `--json` output, and `process.exitCode`).
- **`src/workspace/`** — Everything about files on disk (scenario resolution, `assessment.yaml` loading, atomic staging, starter snapshots, unified diffs, and resets).
- **`src/docker/`** — Everything talking to OS processes, Docker CLI, Docker Compose v2, tar streams, and HTTP healthchecks.
- **`src/grader/`** — Everything about verifying sealed tests, running suites across 5 test runners, scoring, saving/loading reports, and computing grades/ratings.
- **`src/lib/`** — Tiny zero-domain helpers (`constants.ts`, `utils.ts`, `stage.ts`) that never import other `src/` folders.

---

## 3. Deep Dive: Every Module Explained Simply

### A. `src/workspace/` — Managing the Local Scenario Folder

| File | What It Does | Key Details & Safeguards |
|---|---|---|
| **`fetcher.ts`** | Resolves `<slug> --stack <stack> --version <semver>` into a Docker image reference (`<registry>/<slug>:<stack>-<version>`). | Defines a swappable `ScenarioFetcher` interface so Milestone 2 can plug in an HTTP catalog API without touching `pull.ts`. Validates inputs strictly to block path traversal and OCI ref hijacking. |
| **`manifest.ts`** | Reads `<dir>/assessment.yaml` and validates it using `@rp-studio/shared`. | Returns a typed discriminated union (`not-found` / `read-error` / `invalid-manifest` / `ok`) with bulleted field errors instead of throwing raw exceptions. |
| **`staging.ts`** | Protects target folders and runs **atomic sibling staging** during `rps pull`. | `validateTargetDir()` refuses root dirs, `cwd` or its ancestors, files, symlinks, and non-empty dirs without `--force`. `withSiblingStage()` extracts into a hidden temp sibling folder in the same drive/filesystem (avoiding Windows/Linux `EXDEV` cross-device rename errors), verifies everything, then swaps it into place (rolling back and cleaning up on any crash). |
| **`walk.ts`** | Recursively walks a scenario directory, computes SHA-256 hashes, and enforces safe relative paths. | Ignores `.rp-studio/`, `.git/`, `node_modules/`, `dist/`, `build/`, `server/bin`, `server/obj`, and CLI metadata files (`.grader/.last-report.json`, `.grader/.attempt.json`). Separates runtime SQLite files (`*.db`, `*.db-wal`, `*.db-shm`, `*.db-journal`). |
| **`snapshot.ts`** | Saves a clean copy of the starter files right after `rps pull` into `.rp-studio/starter/` + SHA-256 hashes in `.rp-studio/snapshot.json`. | Powers offline, git-free `rps diff` and `rps reset` without ever interfering with a developer's own `.git/` repository. |
| **`diff.ts`** | Compares current workspace files against `.rp-studio/starter/` and generates git-style unified diffs using the `diff` package. | Probes the first 8 KB for NUL bytes to skip binary files cleanly, and caps per-file patch generation at `1 MiB` so giant files never freeze the terminal. |
| **`reset.ts`** | Restores modified/deleted starter files, deletes files added by the candidate, and wipes local SQLite `*.db*` files. | Warns cleanly with an `"Run rps down first"` hint if Windows holds an `EBUSY`/`EPERM` file lock on a running SQLite database. |

---

### B. `src/docker/` — Talking Safely to Docker, Compose & Healthchecks

| File | What It Does | Key Details & Safeguards |
|---|---|---|
| **`exec.ts`** | Low-level hardened OS process spawner shared by Docker & Compose. | Always uses `spawn(..., { shell: false })` (zero shell injection). On Windows, resolves `.exe` strictly from `process.env.PATH` (blocks CWD binary hijacking like a rogue `./docker.exe`). Supports bounded draining `stdout`/`stderr` collectors (prevents OS pipe deadlocks and OOM floods) and `SIGTERM → 2s → SIGKILL` timeout cleanup. |
| **`errors.ts`** | Pure error-classification & sanitization helpers. | Validates Docker image refs (`validateImageRefArg`), strips ANSI/OSC terminal escape codes from container logs, distinguishes "Docker daemon stopped" from "image not found", and recognizes `Ctrl+C` (`SIGINT` / `130` / Windows `0xC000013A`). |
| **`client.ts`** | Thin `DockerClient` adapter wrapping `docker info`, `docker image inspect`, and `docker pull`. | Injectable `CommandExecutor` lets all 12 unit tests run in milliseconds with zero live Docker daemon required. |
| **`tar.ts`** | Unpacks a POSIX tar stream onto the host using `tar` v8 (no host `tar` binary needed). | Blocks **Tar-Slip** (`../` or absolute paths), allows only regular files and directories (rejects symlinks, hardlinks, FIFOs, device nodes), clears container UID/GID ownership (`preserveOwner: false`), and enforces tar-bomb caps (`5,000` entries / `100 MiB`). |
| **`extract.ts`** | Streams clean starter files out of `/app` inside a scenario Docker image into the staging directory. | Runs `docker run --rm --pull=never --network=none --read-only --entrypoint tar <image> -cf - --exclude=node_modules ... -C /app .` and pipes directly into `tar.ts`. No app code runs, no network is allowed, and Linux `node_modules/` never pollute the host. |
| **`compose.ts`** | Docker Compose v2 adapter (`checkCompose`, `up`, `down`, `ps`, `logs`, `exec`, `runOneShot`). | Always pins `-f <dir>/docker-compose.yml --project-directory <dir>` so Compose never walks up parent folders. Uses `-T` on `exec`/`run` so Windows PowerShell & CI pipes work cleanly. Provides `runOneShot()` (`docker compose run --rm --no-deps --no-ports -T`) for isolated grading runs. |
| **`preflight.ts`** | Shared 2-step preflight used by `up`, `down`, `repro`, and `test`. | `ensureComposeFile(dir)` verifies `docker-compose.yml` is a real regular file via `lstat` (blocks symlinks). `ensureComposeReady()` verifies Docker daemon + Compose v2 are available. |
| **`health.ts`** | Pure HTTP poller that waits until `manifest.healthcheck.url` returns `2xx`. | **SSRF-protected:** only permits `http:`/`https:` on loopback (`localhost`, `127.0.0.1`, `[::1]`, blocking cloud metadata & `0.0.0.0`). Cancels response bodies (no socket leaks), supports `Ctrl+C` (`AbortSignal`), and checks `isAlive()` each tick so crashed containers fail fast instead of waiting 30 seconds. |

---

### C. `src/grader/` — Integrity, Multi-Runner Grading, Persistence & Rating

This is the core grading pipeline powering **`rps test`** and **`rps report`**:

```text
rps test
  ├── 1. integrity.ts      → verify .grader/.integrity.json SHA-256 hashes (fail-closed)
  ├── 2. engine.ts         → orchestrate baseline + discovered .grader/ task suites
  │     ├── runners.ts     → pick matching adapter (node:test | vitest | jest | dotnet-test | go-test)
  │     ├── compose.ts     → run each suite in its own ephemeral container with timeout -k 2
  │     └── parsers.ts     → parse output & classify as pass | fail | crash | timeout
  └── 3. report.ts         → atomically persist .grader/.last-report.json

rps report
  ├── 1. report.ts         → lstat-check + read .grader/.last-report.json
  ├── 2. report-parser.ts  → strictly validate JSON schema (zero casts)
  ├── 3. rating.ts         → compute Grade (S-F) + Codeforces Performance Rating & Rank
  └── 4. commands/report.ts→ print aligned scorecard table (or --json)
```

| File | What It Does | How It Works Under the Hood |
|---|---|---|
| **`types.ts`** | Shared TypeScript interfaces for grading (`GraderReport`, `SuiteResult`, `IntegrityCheckResult`, `GraderTestRunner`). | Derived directly from `@rp-studio/shared`'s `StackConfig` & `Difficulty` types so stack/runner changes propagate at compile time. |
| **`integrity.ts`** | Fail-closed tamper detector for sealed grading tests. | Reads `.grader/.integrity.json` with `lstat` (blocks symlinks), rejects any path traversal (`..` / absolute paths / drive letters), recomputes SHA-256 for every listed test file, and optionally checks `blueprintContractHash` when present. Any mismatch immediately aborts grading (`0/100`). |
| **`runners.ts`** | Compile-time exhaustive 5-runner Strategy registry. | Maps every `StackConfig["testRunner"]` (`node:test`, `vitest`, `jest`, `dotnet-test`, `go-test`) to file-discovery filters, `timeout -k 2 <sec>` container commands, and output parsers. Validates every suite filename against `/^[a-zA-Z0-9._/-]+$/` to prevent shell injection. |
| **`parsers.ts`** | Pure test-output parsers + suite status classifier. | Parses Node TAP, Jest/Vitest JSON, `dotnet test` summaries, and Go `-json` NDJSON into `{ passed, failed, skipped, total, failureNames }`. `classifySuiteExecution()` distinguishes **`pass`**, **`fail`**, **`crash`** (non-zero exit with 0 parsed tests), and **`timeout`** (exit `124`/`137` or host timeout), extracting ANSI-stripped crash snippets. |
| **`engine.ts`** | **The grading orchestrator (`runGradingEngine`).** | Runs in 6 stages: **(1)** picks the runner adapter & snapshots `elapsedMinutes`; **(2)** runs fail-closed `verifyIntegrity()`; **(3)** executes the `baseline` suite (`weight: 0`, must pass to prevent regressions); **(4)** discovers sealed task suites in `.grader/` and splits 100 pts evenly via `computeTaskWeights()`; **(5)** runs each task suite inside its own fresh ephemeral container via `composeClient.runOneShot()` so crashes/DB state never leak across tasks; **(6)** aggregates `earned`, `percentage`, and `passed` into a `GraderReport`. |
| **`report-parser.ts`** | Pure cast-free validator for persisted `.last-report.json` files. | Validates `schemaVersion === 1`, literal unions, finite numbers, integrity object, baseline, tasks, and score — returning `null` on any corruption or schema mismatch. |
| **`report.ts`** | Elapsed time lookup & atomic disk persistence. | `computeElapsedMinutes()` checks `.grader/.attempt.json` (`startedAt`) first, falls back to `.rp-studio/snapshot.json` (`createdAt`), and clamps clock skew to `>= 0`. `saveLastReport()` writes to `.last-report-<uuid>.tmp` and atomically `rename()`s it into place. Both save and load run `lstat()` on `.grader/` **and** the leaf file to block symlink escapes. |
| **`rating.ts`** | Pure Grade (`S`–`F`) & Codeforces Performance Rating evaluator. | Maps `difficulty` to a base rating (`entry: 1000`, `junior: 1200`, `mid: 1500`, `senior: 1900`), applies score penalty (`-6`/missing `%`), speed bonus / overtime penalty (`±200` cap), and baseline regression cap (`D`, `-200`), then maps the result to a Codeforces rank (`Unrated`, `Newbie`, `Pupil`, `Specialist`, `Expert`, `Candidate Master`, `Master`). Official multi-scenario account rating deltas are computed server-side in the Milestone 2 API. |

---

### D. `src/lib/` — Tiny Shared Primitives

- **`constants.ts`** — Cross-command defaults (`DEFAULT_REGISTRY = "ghcr.io/rp-studio"`).
- **`utils.ts`** — Safe `unknown` error extractors (`getErrnoCode`, `toErrorMessage`).
- **`stage.ts`** — `createStageGuard<S>()`: a tiny TypeScript assertion helper (`asserts result is { ok: true }`) that eliminates nested `if (!x.ok)` staircases in multi-step commands (`pull`, `up`, `down`, `repro`, `test`) while keeping typed Result unions and zero `as` casts.

---

## 4. Every CLI Command at a Glance

| Command | Purpose | Key Flags | Exit Codes |
|---|---|---|---|
| **`rps info [dir]`** | Inspect `assessment.yaml`, stack profile, commands, and Docker image ref | `--json`, `--registry <url>` | `0` valid · `1` missing/invalid manifest |
| **`rps pull <slug>`** | Download scenario image, atomically extract starter workspace, save starter snapshot | `--stack <stack>` *(req)*, `--version`, `--dir`, `--registry`, `--no-pull`, `--force` | `0` extracted · `1` validation/Docker/staging failure |
| **`rps diff [dir]`** | Show added/modified/deleted files & unified line diffs vs. starter snapshot | `--stat`, `--json` | `0` diff printed · `1` missing/corrupt snapshot |
| **`rps reset [dir]`** | Restore starter files, remove added files, wipe `*.db*` | `-y, --yes` *(preview without `--yes`)* | `0` preview/reset ok · `1` error/lock |
| **`rps up [dir]`** | Start scenario container (`--no-build` default) and wait for `/api/health` | `--build` | `0` healthy · `1` crash/timeout/`Ctrl+C` |
| **`rps down [dir]`** | Stop scenario container & remove orphans (works even if `assessment.yaml` is broken) | `-v, --volumes` | `0` stopped · `1` Docker/compose error |
| **`rps repro [dir]`** | Run `manifest.commands.repro` inside the running `app` container | *(none)* | Forwards repro script's exact exit code |
| **`rps test [dir]`** | Verify integrity, grade baseline + tasks in isolated containers, persist `.last-report.json` | `--json`, `--timeout <ms>` | `0` passed (100% + verified) · `1` incomplete/tampered/error |
| **`rps report [dir]`** | Display saved scorecard, elapsed time, Grade (`S`–`F`), and Codeforces Performance Rating | `--json` | `0` loaded & printed · `1` missing/corrupt report |

---

## 5. How Grading & Rating Work (Concrete Example)

Suppose you attempt a **`mid`** scenario (`1500` base rating, `60 min` timebox) with 2 task suites (`50 pts` each):

| Scenario Outcome | Score | Elapsed | Grade | Performance Rating | Rank |
|---|---|---|---|---|---|
| Integrity verified, baseline pass, both tasks pass | `100%` | `30 min / 60 min` | **`S`** (Mastered) | **`1600`** (`1500 + 100` speed) | **Expert** |
| Integrity verified, baseline pass, both tasks pass | `100%` | `90 min / 60 min` | **`A`** (Over Timebox) | **`1440`** (`1500 - 60` overtime) | **Specialist** |
| Integrity verified, baseline pass, 75% task score | `75%` | `45 min / 60 min` | **`B`** (Solid) | **`1350`** (`1500 - 150` score) | **Pupil** |
| Integrity verified, **baseline regressed**, 100% tasks | `100%` | `40 min / 60 min` | **`D`** (Baseline Regressed) | **`1300`** (`1500 - 200` penalty) | **Pupil** |
| `.grader/` test file tampered with | `0%` | any | **`F`** (Integrity Failed) | **`0`** | **Unrated** |

> **Local CLI vs. API Trust Boundary:** `rps report` shows a local single-attempt estimate. In **Milestone 2**, `rps submit` sends the report to the NestJS API, which computes official account rating deltas (`oldRating → newRating`) and XP server-side based on all scenarios you solve and their difficulties.
