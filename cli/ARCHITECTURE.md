# `@rp-studio/cli` — Architecture & Build Log

> Living architecture doc for the candidate-facing CLI (`rps` / `rp-studio`). Updated as each build step lands.
>
> For locked-in Mini-ADRs, security invariants, and command contracts, see [SPEC.md](./SPEC.md).

---

## 1. What This Package Does

`@rp-studio/cli` (`rps` / `rp-studio`) is the public CLI candidates install and run locally to inspect (`info`), pull (`pull`), diff/reset (`diff`/`reset`), run (`up`/`down`/`repro`), and grade (`test`/`report`) RP Studio backend engineering scenarios.

---

## 2. High-Level Architecture (Pure Core, Imperative Shell)

Each command lives in `src/commands/` and composes focused domain modules (`src/workspace/*`, `src/docker/*`, `src/lib/*`) while keeping `@rp-studio/shared` 100% pure and browser-safe.

```mermaid
flowchart LR
  Entry["Composition Root\n(src/index.ts)"]
  CLI["Program Factory\n(src/cli.ts: createProgram)"]

  InfoCmd["commands/info.ts\n(runInfo, formatScenarioInfo)"]
  PullCmd["commands/pull.ts\n(runPull, formatPullSuccess)"]
  DiffCmd["commands/diff.ts\n(runDiff, formatDiffOutput)"]
  ResetCmd["commands/reset.ts\n(runReset, formatResetSuccess)"]
  UpCmd["commands/up.ts\n(runUp, formatUpSuccess)"]
  DownCmd["commands/down.ts\n(runDown, formatDownSuccess)"]
  ReproCmd["commands/repro.ts\n(runRepro)"]
  TestCmd["commands/test.ts\n(runTest, formatTestReport)"]
  ReportCmd["commands/report.ts\n(runReport, formatScorecardTable)"]

  Staging["Atomic Staging\n(src/workspace/staging.ts)"]
  Snapshot["Starter Snapshot\n(src/workspace/snapshot.ts)"]
  DiffEngine["Unified Diff\n(src/workspace/diff.ts)"]
  ResetEngine["Workspace Reset\n(src/workspace/reset.ts)"]
  Manifest["Manifest Loader\n(src/workspace/manifest.ts)"]
  Fetcher["ScenarioFetcher\n(src/workspace/fetcher.ts)"]
  GraderEngine["Multi-Runner Grader\n(src/grader/engine.ts)"]
  Integrity["Integrity Verifier\n(src/grader/integrity.ts)"]
  Runners["5-Runner Adapters\n(src/grader/runners.ts, parsers.ts)"]
  ReportStore["Report Store & Rating\n(src/grader/report.ts, report-parser.ts, rating.ts)"]
  DockerClient["Docker CLI Client\n(src/docker/client.ts)"]
  ComposeClient["Docker Compose v2\n(src/docker/compose.ts)"]
  Preflight["Compose Preflight\n(src/docker/preflight.ts)"]
  Health["HTTP Health Poller\n(src/docker/health.ts)"]
  DockerExtract["Tar Stream Extractor\n(src/docker/extract.ts)"]
  Lib["Shared Leaf Helpers\n(src/lib/constants.ts, utils.ts, stage.ts)"]
  Shared["@rp-studio/shared\n(schemas, deriveStackProfile,\nbuildImageRef)"]

  Entry --> CLI
  CLI --> InfoCmd
  CLI --> PullCmd
  CLI --> DiffCmd
  CLI --> ResetCmd
  CLI --> UpCmd
  CLI --> DownCmd
  CLI --> ReproCmd
  CLI --> TestCmd
  CLI --> ReportCmd

  InfoCmd --> Manifest
  InfoCmd --> Lib
  InfoCmd --> Shared
  Manifest --> Shared
  Manifest --> Lib

  PullCmd --> Fetcher
  PullCmd --> DockerClient
  PullCmd --> DockerExtract
  PullCmd --> Staging
  PullCmd --> Snapshot
  PullCmd --> Manifest
  PullCmd --> Lib
  UpCmd --> Manifest
  UpCmd --> Preflight
  UpCmd --> ComposeClient
  UpCmd --> Health
  UpCmd --> Lib
  DownCmd --> Preflight
  DownCmd --> ComposeClient
  DownCmd --> Lib
  ReproCmd --> Manifest
  ReproCmd --> Preflight
  ReproCmd --> ComposeClient
  ReproCmd --> Lib
  TestCmd --> Manifest
  TestCmd --> Preflight
  TestCmd --> GraderEngine
  TestCmd --> ReportStore
  TestCmd --> Lib
  ReportCmd --> ReportStore
  GraderEngine --> Integrity
  GraderEngine --> Runners
  GraderEngine --> ReportStore
  GraderEngine --> ComposeClient
  Preflight --> DockerClient
  Preflight --> ComposeClient
  ComposeClient --> Exec
  ComposeClient --> Errors
  Health --> Lib
  DiffCmd --> DiffEngine
  ResetCmd --> ResetEngine
  ResetCmd --> Snapshot
  DiffEngine --> Snapshot
  ResetEngine --> Snapshot
  Staging --> Lib
  Snapshot --> Lib
  DockerExtract --> TarUnpack["Tar Stream Unpacker\n(src/docker/tar.ts)"]
  DockerClient --> Exec["OS Process Runner\n(src/docker/exec.ts)"]
  DockerClient --> Errors["Docker Error Classifiers\n(src/docker/errors.ts)"]
  DockerExtract --> Exec
  DockerExtract --> Errors
  Exec --> Lib
  TarUnpack --> Lib

  Fetcher --> Lib
  Fetcher --> Shared
```

### End-to-End `rps pull` Flow

1. **Resolve (`src/workspace/fetcher.ts`):** Validate `slug`, `stack`, `version`, and `registry` → build `imageRef`.
2. **Guard Target (`src/workspace/staging.ts`):** Validate target folder (`lstat` blocks root, `cwd`/ancestors, symlinks, files, and non-empty dirs without `--force`).
3. **Prepare Image (`src/docker/client.ts`):** Check `docker info`, then stream `docker pull` (or verify local cache via `docker image inspect` when `--no-pull` is passed).
4. **Stage & Extract (`src/workspace/staging.ts` + `src/docker/extract.ts` + `src/docker/tar.ts`):** Open hidden sibling temp folder in `path.dirname(targetDir)`, stream `/app` out via locked-down `docker run --entrypoint tar` (skipping `node_modules/`, build dirs, and `*.db*`), and enforce Tar-Slip/allow-list/bomb limits before writing any byte.
5. **Verify, Snapshot & Commit (`src/workspace/manifest.ts` + `snapshot.ts` + `staging.ts`):** Validate `assessment.yaml` inside staging, save clean `.rp-studio/starter/` + SHA-256 `snapshot.json`, then atomically rename/backup-swap into place (or clean up staging automatically on any failure).
6. **Report (`src/commands/pull.ts`):** Print scenario title, image ref, file count/size, target directory, and next steps.

---

## 3. Current File Map (Block 7 Complete — `feat/cli-report`)

```text
cli/
├── package.json                  # Public package, bin: { rps, rp-studio }, files: ["dist"]
├── tsconfig.json                 # Strict NodeNext ESM typecheck (noEmit, includes src + tests)
├── tsconfig.build.json           # Build config (rootDir: src -> dist, zero tests in dist/)
├── README.md                     # Concise quick-start entrypoint (auto-rendered on GitHub)
├── SPEC.md                       # Command contracts, Mini-ADRs, and security invariants
├── ARCHITECTURE.md               # This file (structure, patterns, security map & build log)
├── src/                          # 100% production code (2 entrypoints + 5 domain folders)
│   ├── index.ts                  # Executable entrypoint (#!/usr/bin/env node -> parseAsync)
│   ├── cli.ts                    # createProgram() + runtime package.json version loader
│   ├── commands/                 # User-facing CLI commands (1 file per command)
│   │   ├── info.ts               # runInfo(), formatScenarioInfo(), registerInfoCommand()
│   │   ├── pull.ts               # runPull(), formatPullSuccess(), registerPullCommand()
│   │   ├── diff.ts               # runDiff(), formatDiffOutput(), registerDiffCommand()
│   │   ├── reset.ts              # runReset(), formatResetSuccess(), registerResetCommand()
│   │   ├── up.ts                 # runUp(), formatUpSuccess(), registerUpCommand()
│   │   ├── down.ts               # runDown(), formatDownSuccess(), registerDownCommand()
│   │   ├── repro.ts              # runRepro(), registerReproCommand()
│   │   ├── test.ts               # runTest(), formatTestReport(), registerTestCommand()
│   │   └── report.ts             # runReport(), formatScorecardTable(), registerReportCommand()
│   ├── grader/                   # Multi-runner local grader, report store & Codeforces performance rating
│   │   ├── types.ts              # GraderReport, SuiteResult, IntegrityCheckResult, GraderTestRunner
│   │   ├── integrity.ts          # Fail-closed .grader/.integrity.json SHA-256 + optional blueprint check
│   │   ├── parsers.ts            # Pure TAP, Jest/Vitest JSON, dotnet-test, Go NDJSON & status classifier
│   │   ├── runners.ts            # Compile-time exhaustive 5-runner Strategy adapters & timeout wrappers
│   │   ├── engine.ts             # Suite discovery, isolated ephemeral execution & 100-pt scoring
│   │   ├── rating.ts             # Pure Grade (S–F) & Codeforces performance rating/rank evaluator
│   │   ├── report-parser.ts      # Pure cast-free unknown validator for persisted GraderReport JSON
│   │   └── report.ts             # Elapsed time lookup + symlink-safe atomic .last-report.json I/O
│   ├── workspace/                # Scenario resolution, manifest loading, staging, snapshots & diff
│   │   ├── fetcher.ts            # ScenarioFetcher interface + M1 RegistryScenarioFetcher
│   │   ├── manifest.ts           # I/O: reads & validates assessment.yaml (Result pattern)
│   │   ├── staging.ts            # Target dir guard + Execute-Around withSiblingStage() transaction
│   │   ├── walk.ts               # Workspace file walker, ignore rules, path containment & SHA-256
│   │   ├── snapshot.ts           # .rp-studio/starter/ copy, snapshot.json save/load & change scan
│   │   ├── diff.ts               # Unified patch generation (diff pkg) + binary/1 MiB guards
│   │   └── reset.ts              # Workspace reset primitive (restore, prune added, wipe *.db*)
│   ├── docker/                   # OS process runner, Docker client, Compose adapter, health & tar
│   │   ├── exec.ts               # Hardened OS process runner (PATH-only Windows exec, cwd, bounded streams)
│   │   ├── errors.ts             # Pure Docker arg validation, ANSI sanitizer, shared failure/Ctrl+C classifiers
│   │   ├── client.ts             # Thin DockerClient adapter (checkDaemon, imageExists, pullImage)
│   │   ├── compose.ts            # Docker Compose v2 adapter (checkCompose, up, down, ps, logs, exec)
│   │   ├── preflight.ts          # Shared ensureComposeFile() (lstat) & ensureComposeReady() checks
│   │   ├── health.ts             # Pure loopback-only HTTP healthcheck poller with AbortSignal & crash hook
│   │   ├── tar.ts                # Hardened tar v8 stream unpacker (zero Docker/process coupling)
│   │   └── extract.ts            # Locked-down docker run --entrypoint tar + stream coordinator
│   └── lib/                      # Pure zero-domain leaf helpers (never imports other src/ folders)
│       ├── constants.ts          # Cross-command defaults (DEFAULT_REGISTRY)
│       ├── utils.ts              # Shared leaf error helpers (getErrnoCode, toErrorMessage)
│       └── stage.ts              # Command-scoped createStageGuard<S>() assertion narrowing helper
└── tests/                        # Mirrors src/ 1-to-1
    ├── cli.test.ts               # CLI integration tests (--version, --help, --json, exitCode)
    ├── commands/
    │   ├── info.test.ts          # Unit + temp-dir integration tests for info
    │   ├── pull.test.ts          # End-to-end pull orchestration, --no-pull, --force rollback tests
    │   ├── diff.test.ts          # rps diff formatting, --stat, and missing-snapshot tests
    │   ├── reset.test.ts         # rps reset confirmation guard, --yes reset & diff-empty tests
    │   ├── up.test.ts            # rps up flow, pre-Docker SSRF block, crash tail logs & Ctrl+C tests
    │   ├── down.test.ts          # rps down manifest-free teardown & --volumes tests
    │   ├── repro.test.ts         # rps repro not-running guard, exit-code forwarding & Ctrl+C tests
    │   ├── test.test.ts          # rps test timeout validation, persistence & tampered guard tests
    │   └── report.test.ts        # rps test -> rps report round-trip, scorecard table & grade/rating tests
    ├── grader/
    │   ├── integrity.test.ts     # Fail-closed SHA-256, traversal, missing/corrupt & blueprint tests
    │   ├── runners.test.ts       # All 5 runner command builders, shell-injection & parser tests
    │   ├── engine.test.ts        # Weights, fail-closed tampered skip, pass/fail/crash/timeout scoring
    │   ├── rating.test.ts        # Codeforces rank bands, speed/overtime/regression & tampered rating tests
    │   └── report.test.ts        # Atomic save/load, corrupt schema rejection, elapsed time & diff ignore tests
    ├── workspace/
    │   ├── fetcher.test.ts       # Unit + security boundary tests for slug/stack/version/registry
    │   ├── staging.test.ts       # Target dir guards + atomic sibling staging/swap tests
    │   ├── snapshot.test.ts      # Snapshot save/load, change scan & traversal guard tests
    │   ├── diff.test.ts          # Unified patch, binary skip, 1 MiB cap & --stat tests
    │   └── reset.test.ts         # Workspace reset, *.db* cleanup & symlink safety tests
    ├── docker/
    │   ├── exec.test.ts          # Real child-process tests (ENOENT, 64–128 KB pipe caps, timeout kill)
    │   ├── errors.test.ts        # Validation, ANSI stripping, daemon-vs-not-found, Ctrl+C tests
    │   ├── client.test.ts        # Deterministic adapter tests via injected fake CommandExecutor
    │   ├── compose.test.ts       # Compose v2 adapter tests (up/down/ps/logs/exec, port hints, -T)
    │   ├── preflight.test.ts     # ensureComposeFile() & ensureComposeReady() preflight tests
    │   ├── health.test.ts        # SSRF loopback checks, retry/timeout, fast crash & AbortSignal tests
    │   ├── tar.test.ts           # Tar-Slip, absolute path, symlink/hardlink/FIFO, tar-bomb tests
    │   └── extract.test.ts       # Docker args, stream piping, early abort kill, timeout tests
    └── helpers/
        └── tar-builder.ts        # Authentic POSIX ustar tar generator for archive security tests
```

---

## 4. Key Patterns Used (and Why)

| Pattern                                                 | Where                                                                                                                                        | Why It Earns Its Keep                                                                                                                                                                            |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Composition Root**                                    | `src/index.ts` → `src/cli.ts`                                                                                                                | Keeps `createProgram()` pure and testable in Vitest without `process.exit()` killing the test worker.                                                                                            |
| **Command Registration**                                | `registerInfoCommand`, `registerPullCommand`                                                                                                 | Keeps `src/cli.ts` ~30 lines even as Blocks 4–7 add `diff`, `reset`, `up`, `down`, `repro`, `test`, and `report`.                                                                                |
| **Result Pattern (Discriminated Unions)**               | `LoadManifestResult`, `InfoResult`, `FetchScenarioResult`, `DockerClientResult`, `ImageExistsResult`, `ExtractWorkspaceResult`, `PullResult` | Makes invalid states unrepresentable and turns expected failures (missing file, bad YAML, invalid flag, daemon down, timeout, `Ctrl+C`) into typed values instead of uncaught exceptions.        |
| **Strategy / Adapter**                                  | `ScenarioFetcher` (`src/workspace/fetcher.ts`), `DockerClient` (`src/docker/client.ts`), `ComposeClient` (`src/docker/compose.ts`)           | Decouples commands from raw registry URLs and Docker CLI flags, centralizes safety/error mapping in one place, and enables millisecond unit tests with fake executors.                           |
| **Parse, Don't Validate + Compile-Time Exhaustiveness** | `workspace/fetcher.ts` (`STACK_PROFILE_MAP: Record<StackProfile, true>`)                                                                     | Narrows raw CLI strings once at the boundary; fails TypeScript compilation automatically if `@rp-studio/shared` adds a new `StackProfile`.                                                       |
| **Making Illegal States Unrepresentable**               | `CommandExecOptions.mode` (`"capture-stderr" \| "inherit"`)                                                                                  | Prevents callers from passing unconsumed `stdout: "pipe"` combinations that deadlock the OS pipe buffer on chatty commands like `docker info`.                                                   |
| **Injectable I/O Port**                                 | `CommandExecutor` (`src/docker/client.ts`), `PullDependencies` (`src/commands/pull.ts`)                                                      | Allows deterministic millisecond unit tests for `ENOENT`, timeouts, `SIGINT`, and daemon errors without requiring Docker Desktop running.                                                        |
| **Composition over Duplication**                        | `InfoData` embeds `manifest: AssessmentManifest`; `src/lib/` holds `constants.ts` & `utils.ts`                                               | Eliminates schema drift with `@rp-studio/shared` and keeps module dependencies strictly one-way (`commands/* → workspace/* & docker/* → lib/*`).                                                 |
| **Execute-Around (Loan Pattern)**                       | `withSiblingStage()` (`src/workspace/staging.ts`)                                                                                            | Wraps staging creation, atomic backup-swap commit, and `finally` cleanup in one reusable transaction boundary so callers cannot forget cleanup.                                                  |
| **TypeScript Assertion Narrowing**                      | `createStageGuard<S>()` (`src/lib/stage.ts`), used in `commands/{pull,up,down,repro}.ts`                                                     | Narrows any `{ ok: true } \| { ok: false; message: string }` union with zero `as` casts and command-scoped error types, keeping command pipelines flat while preserving typed Result boundaries. |
| **Pure Core / Imperative Shell**                        | `runInfo` & `formatScenarioInfo` vs `registerInfoCommand`                                                                                    | Lets unit tests verify business logic and formatting directly without mocking `stdout`/`stderr`.                                                                                                 |
| **Single Source of Truth**                              | `getCliVersion()` via `import.meta.url`                                                                                                      | Reads `cli/package.json` at runtime without breaking `tsconfig.json`'s `rootDir: "src"` (`TS6059`).                                                                                              |

---

## 5. Security & Reliability Controls by Module

| Module | Threat / Failure Mode Solved | Concrete Mechanism |
|---|---|---|
| `src/workspace/fetcher.ts` | Path traversal, CLI arg injection, OCI ref hijacking, prototype lookup bypass, silent empty `--version ""` | Reuses `slugSchema` & `versionSchema` (`!== undefined`), strict OCI host/port/path regex, `Object.prototype.hasOwnProperty` in `isStackProfile()`. |
| `src/docker/exec.ts` | Command injection, Windows CWD binary hijacking, OS pipe deadlock, memory bloat, hung processes & zombie timers | `spawn(..., { shell: false })`, `resolveExecutable()` (`PATH`-only `.exe`), `stdio: ["ignore", "ignore", "pipe"]`, 8 KB bounded draining `stderr`, `SIGTERM → 2s → SIGKILL` with `.unref()` + `settled` guard, `windowsHide: true`. |
| `src/docker/errors.ts` & `client.ts` | Defense-in-depth arg injection, terminal/log injection, daemon-down misclassified as missing image, `Ctrl+C` false failures | `validateImageRefArg()` with `JSON.stringify()`, ANSI/OSC-stripping `summarizeStderr()`, daemon-connection-first `isImageNotFoundResult()`, cross-platform `SIGINT`/`130`/`0xC000013A` `isInterruptedResult()`. |
| `src/docker/{compose,preflight,health}.ts` & `commands/up.ts` | SSRF via tampered `healthcheck.url`, host shell injection, symlink/parent-dir compose hijacking, Windows TTY & `0.0.0.0` errors, hung probes/leaked sockets, blind 30s startup waits | Pre-Docker loopback-only `validateHealthcheckUrl()`, `lstat` compose-file check (`preflight.ts`), `AbortSignal.any` + `response.body.cancel()` + `isAlive()` fast crash hook (`health.ts`), pinned `-f`/`--project-directory`, service name allow-list, `exec -T`, ANSI-stripped tail logs, port-conflict hints (`compose.ts`), `SIGINT` cleanup in `finally` (`up.ts`). |
| `src/grader/{integrity,parsers,runners,engine}.ts` & `commands/test.ts` | Tampered grading tests, `.integrity.json` path traversal/symlinks, shell injection via suite filenames, zombie container processes on hang, 500 MB log floods | Fail-closed SHA-256 + `lstat` integrity check (`integrity.ts`), strict `/^[a-zA-Z0-9._/-]+$/` target allow-list (`runners.ts`), isolated `docker compose run --rm --no-deps --no-ports -T` + double timeout (`timeout -k 2` + host timeout) + 64 KiB bounded output (`compose.ts`, `engine.ts`). |
| `src/grader/{report,report-parser,rating}.ts` & `commands/report.ts` | Symlink escape on `.grader/` or `.last-report.json`, half-written corrupt JSON on crash, untrusted/tampered report schema, negative clock skew, diff/reset noise | Parent-dir & leaf `lstat` checks, atomic `.last-report-<uuid>.tmp` + `rename` with cleanup (`report.ts`), cast-free `parseGraderReport()` (`report-parser.ts`), `Math.max(0, ...)` elapsed clamping, `IGNORED_REL_FILES` in `walk.ts`, pure tamper-resistant `evaluateAttemptRating()` (`rating.ts`). |
| `src/docker/tar.ts` & `extract.ts` | Arbitrary code execution during extract, silent network pull, Tar-Slip (`../`), symlink/hardlink/FIFO escape, tar bombs, stream/child-exit races | `docker run --rm --pull=never --network=none --read-only --entrypoint tar` (`extract.ts`), `tar` v8 `strict: true` + `preservePaths: false` + `onEntry` allow-list (`File`/`OldFile`/`Directory`) + `5,000` entry & `100 MiB` caps (`tar.ts`), immediate child `SIGTERM→SIGKILL` on abort. |
| `src/workspace/staging.ts` & `commands/pull.ts` | Destructive overwrites, symlink/root/`cwd` clobbering, half-extracted broken folders, Windows/Linux `EXDEV` cross-device rename errors | `lstat` target checks (blocks symlinks, files, root, `cwd`/ancestors on `win32`/`darwin`/`linux`), fail-closed non-empty check (`--force` required), hidden sibling staging in `path.dirname(targetDir)`, post-extract `loadManifest()` + `saveStarterSnapshot()` before backup-swap commit with rollback on failure. |
| `src/workspace/{walk,snapshot,diff,reset}.ts` & `commands/{diff,reset}.ts` | Tampered `snapshot.json` path traversal (`../../`), symlink escape, binary terminal corruption, 50 MB diff freeze, accidental data wipe, Windows `EBUSY` DB locks | Strict POSIX relative path validation + `resolveContainedPath()` containment (`walk.ts`), `withFileTypes` symlink safety, binary NUL-byte probe + 1 MiB cap (`diff.ts`), fail-closed `rps reset` preview requiring `--yes`, `*.db*` wipe with `EBUSY`/`EPERM` hint (`reset.ts`). |

---

## 6. Step-by-Step Build Progress

- [x] **Block 3 — `rps info [dir] [--json] [--registry <url>]`**
  - [x] Step 1: Package scaffold (`package.json`, `tsconfig*.json`, `SPEC.md`), `createProgram()` with dynamic version + typo suggestions, executable `src/index.ts`, and `src/cli.test.ts`.
  - [x] Step 2: `src/manifest.ts` (Result-pattern loader + `ENOENT` narrowing + bulleted schema formatter) and `src/commands/info.ts` (`runInfo`, `formatScenarioInfo`, `registerInfoCommand`).
  - [x] Step 3: Temp-dir Vitest suite (`src/commands/info.test.ts` + `src/cli.test.ts`), live verification on `scenarios/clinic-appointment-hardening`, `cli/README.md`, and `cli/ARCHITECTURE.md`.
- [x] **Block 4 — `rps pull`, `rps diff`, `rps reset`** _(complete on `feat/cli-pull`)_
  - [x] Step 1: `src/constants.ts`, `src/fetcher.ts`, `src/fetcher.test.ts` (10 tests passing).
  - [x] Step 2A: `src/docker/exec.ts`, `src/docker/errors.ts`, `src/docker/client.ts` + paired tests (`exec.test.ts` 6, `errors.test.ts` 12, `client.test.ts` 12 — 52 total CLI tests passing).
  - [x] Step 2B: `src/docker/tar.ts` + `src/docker/extract.ts` + dedicated `cli/tests/` layout (`tar.test.ts` 6, `extract.test.ts` 7 — 65 total CLI tests passing).
  - [x] Step 3: `src/lib/utils.ts`, `src/workspace/staging.ts`, `src/commands/pull.ts`, `tests/workspace/staging.test.ts` (7), `tests/commands/pull.test.ts` (6), wired into `src/cli.ts` + 4-domain folder structure refactor — 79 total CLI tests passing.
  - [x] Step 4: `src/workspace/{walk,snapshot,reset}.ts` + `tests/workspace/{snapshot,reset}.test.ts` (7 tests) wired into `rps pull` — 86 total CLI tests passing.
  - [x] Step 5: `src/workspace/diff.ts`, `src/commands/{diff,reset}.ts` + paired tests (`diff.test.ts` 5, `commands/diff.test.ts` 3, `commands/reset.test.ts` 3, `cli.test.ts` +1 — 98 total CLI tests passing).
- [x] **Block 5 — `rps up`, `rps down`, `rps repro`** _(complete on `feat/cli-runtime`)_
  - [x] Step 5A: `src/docker/{exec,errors,health,compose,preflight}.ts`, `src/lib/stage.ts` + paired tests.
  - [x] Step 5B: `src/commands/{up,down,repro}.ts` + paired tests (`up.test.ts` 5, `down.test.ts` 4, `repro.test.ts` 4 — 131 total CLI tests passing).
- [x] **Block 6 — `rps test`** _(complete on `feat/cli-grader`)_
  - [x] Step 6A: `src/grader/{types,integrity}.ts` + `tests/grader/integrity.test.ts` (6 tests).
  - [x] Step 6B: `src/grader/{parsers,runners}.ts` + `tests/grader/runners.test.ts` (7 tests).
  - [x] Step 6C: `compose.runOneShot`, `src/grader/engine.ts`, `src/commands/test.ts`, `src/cli.ts` + paired tests (`compose.test.ts` +1, `engine.test.ts` 4, `test.test.ts` 3 — 152 total CLI tests passing).
- [x] **Block 7 — `rps report`** *(complete on `feat/cli-report`; `rps hint` & `rps debrief` moved to post-M1 TODO)*
  - [x] Step 7A: `src/grader/{types,rating}.ts` + `tests/grader/rating.test.ts` (7 tests).
  - [x] Step 7B: `src/grader/{report-parser,report}.ts`, `src/workspace/walk.ts` + `tests/grader/report.test.ts` (7 tests).
  - [x] Step 7C: `src/grader/engine.ts`, `src/commands/{test,report}.ts`, `src/cli.ts` + `tests/commands/report.test.ts` (3), `test.test.ts` (+1), `cli.test.ts` — 170 total CLI tests passing.
