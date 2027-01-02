# `@rp-studio/cli` — Candidate CLI Specification

> **Scope:** Public, candidate-facing CLI (`rp-studio`) for inspecting, pulling, running, testing, and submitting RP Studio scenarios (**Blocks 3–8** and **Milestone 2**).
>
> **Boundary (Maintainer Split):** Scenario packaging and Docker image building (`pack`) live in the private maintainer package **`@rp-studio/packager`** (`packager/SPEC.md`). `@rp-studio/cli` stays strictly candidate-focused so `--help` and the published npm binary never expose internal authoring/publishing workflows.

---

## 1. Locked-In Architecture Decisions (Mini-ADRs)

| Decision                                                                                    | Chosen Approach                                                                                                                                                                                                                                                | Tradeoff Accepted                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Modular Command Structure**                                                               | One module per command under `src/commands/` (`info.ts`, later `pull.ts`, `up.ts`, `test.ts`, ...) wired into a thin `src/cli.ts` (`createProgram()`)                                                                                                          | Extra folder upfront in Block 3, in exchange for clean isolation as the CLI grows to 10+ commands across Blocks 3–7.                                                                                                                                                                                                 |
| **Pure `@rp-studio/shared` Boundary**                                                       | Keep `src/manifest.ts` filesystem I/O inside `cli/` instead of moving `node:fs/promises` into `@rp-studio/shared`                                                                                                                                              | ~50 lines of `readFile` + `ENOENT` handling repeated from `packager/`, in exchange for keeping `@rp-studio/shared` 100% browser-safe for future `web/`.                                                                                                                                                              |
| **Machine-Readable Output**                                                                 | `rp-studio info [dir]` prints a clean human summary by default, plus optional `--json` flag                                                                                                                                                                    | ~5 extra lines in `commands/info.ts`, in exchange for scriptable/testable JSON output.                                                                                                                                                                                                                               |
| **Safe Testable Exit Handling**                                                             | Separate `src/index.ts` (executable entrypoint) from `createProgram()` (`src/cli.ts`) and set `process.exitCode = 1` instead of calling `process.exit(1)`                                                                                                      | Slightly more boilerplate than top-level `program.parse()`, in exchange for fast, isolated Vitest tests that never kill the test worker.                                                                                                                                                                             |
| **Public npm Hygiene & Safe Bin Alias**                                                     | Omit `"private": true`, set `"files": ["dist"]`, `"bin": { "rps": "./dist/index.js", "rp-studio": "./dist/index.js" }`, and exclude `*.test.ts` via `tsconfig.build.json`                                                                                      | Requires disciplined build config from Day 1, in exchange for short `rps` ergonomics + unambiguous `rp-studio` fallback. We intentionally avoided `rp` because Windows PowerShell has a built-in `rp -> Remove-ItemProperty` alias that shadows external binaries.                                                   |
| **Runtime Version & Built-in Defaults**                                                     | Read CLI version from `../package.json` via `import.meta.url` (avoiding `TS6059` under `rootDir: "src"`), and keep public defaults (`DEFAULT_REGISTRY`, `MANIFEST_FILENAME`) as constants instead of `.env`                                                    | Assumes `src/cli.ts` and `dist/cli.js` stay 1 level below `package.json`, in exchange for zero version drift, zero-config CLI UX, and no `.env` collision with scenario apps in `cwd`.                                                                                                                               |
| **Filtered `tar` Stream Extraction (Block 4)**                                              | Stream `/app` out of the image via `docker run --rm --entrypoint tar <image> -cf - --exclude=node_modules ... -C /app .` and extract cleanly on the host                                                                                                       | Assumes our Debian-based dev images include `tar` (all 5 profiles do), in exchange for `<1s` extraction with zero Linux `node_modules/` pollution on the host.                                                                                                                                                       |
| **Offline Starter Snapshot (Block 4)**                                                      | Store clean starter files in `.rp-studio/starter/` plus SHA-256 hashes in `.rp-studio/snapshot.json`                                                                                                                                                           | Uses ~1–2 MB extra disk per scenario, in exchange for fast, offline, git-free `rps diff` and `rps reset` that never collide with a candidate's own `.git/`.                                                                                                                                                          |
| **Swappable `ScenarioFetcher` (Block 4)**                                                   | Small `ScenarioFetcher` interface (Strategy/Adapter) with M1 `RegistryScenarioFetcher` resolving `<registry>/<slug>:<stack>-<version>`                                                                                                                         | One extra file (`src/fetcher.ts`) today, in exchange for dropping in M2's `HttpScenarioFetcher` (NestJS catalog API) without rewriting `commands/pull.ts`.                                                                                                                                                           |
| **Wrap `docker` CLI vs. `dockerode` (Block 4)**                                             | Spawn official `docker` CLI via `spawn("docker", args, { shell: false })` instead of calling the Docker Engine HTTP API directly                                                                                                                               | Slightly higher per-call overhead than raw socket HTTP, in exchange for automatic OS credential helpers (`docker login`), Docker Desktop/Colima/OrbStack contexts, proxy support, and native pull progress bars. _Revisit in M3_ for the hosted Linux gVisor judge worker.                                           |
| **Split `src/docker/` Modules (Block 4)**                                                   | Separate `src/docker/` by architectural layer into 5 cohesive modules: `exec.ts` (OS runner), `errors.ts` (pure validation/classifiers), `client.ts` (DockerClient adapter), `tar.ts` (pure archive unpacker), and `extract.ts` (container stream coordinator) | 5 small (~135–220 line) files instead of 2 monoliths, in exchange for strict SRP, zero duplicated stderr/kill logic, independent unit tests (mocked exec vs. real POSIX tar streams), and a clean home for `src/docker/compose.ts` in Block 5.                                                                       |
| **Host Tar Extraction via `tar` Package (Block 4)**                                         | Pipe `docker run --entrypoint tar` `stdout` into the `tar` v8 npm package (`strict: true`, `preservePaths: false`, `preserveOwner: false`) instead of host `tar` binary                                                                                        | Adds one zero-native-addon runtime dependency (`tar`, Node 22+), in exchange for identical Windows/macOS/Linux behavior, built-in Tar-Slip protection, strict `File`/`OldFile`/`Directory` allow-list, and tar-bomb byte/entry limits.                                                                               |
| **Execute-Around Atomic Sibling Staging (Block 4)**                                         | Encapsulate sibling staging, backup-swap commit with rollback, and `finally` cleanup in `withSiblingStage()` (`src/staging.ts`) inside `path.dirname(targetDir)`                                                                                               | Slightly more filesystem logic upfront, in exchange for never leaving half-extracted broken directories on crash/`Ctrl+C`, zero Windows/Linux `EXDEV` cross-device rename errors, and 1-line plug-in for Step 4 snapshots.                                                                                           |
| **Shared `StageGuard<S>` Assertion Narrowing vs. Monad Libraries (Blocks 4–5)**             | Use a shared command-scoped `createStageGuard<S>()` (`src/lib/stage.ts`) with `asserts result is { ok: true }` + `fail(): never` caught at each command's boundary instead of `neverthrow` / `Effect`                                                          | Requires explicit `: StageGuard<Stage>` annotation on bindings (`TS2775`) and keeping internal stage errors caught at command boundaries, in exchange for flat ~25-line `async/await` pipelines across `pull`/`up`/`down`/`repro`, zero `as` casts, zero extra dependencies, and preserving typed Result boundaries. |
| **4-Domain Folder Structure (`commands/`, `workspace/`, `docker/`, `lib/`)**                | Keep only `index.ts` and `cli.ts` at `src/` root; group modules by domain (`commands/`, `workspace/`, `docker/`, `lib/`) with strict one-way dependencies and mirrored `cli/tests/`                                                                            | Slightly more explicit relative imports (`../workspace/manifest.js`, `../lib/utils.js`), in exchange for a clean top-level layout that scales cleanly through Blocks 4–8 (e.g. adding `src/grader/` in Block 6) with zero circular imports.                                                                          |
| **Dedicated `cli/tests/` Layout (Block 4)**                                                 | Keep `cli/src/` 100% production code and mirror test suites in `cli/tests/` (`tsconfig.json` has `noEmit: true` over `src` + `tests`; `tsconfig.build.json` sets `rootDir: src` → `dist`)                                                                      | Slightly longer relative imports (`../../src/...`) in tests, in exchange for clean `src/` browsing and zero risk of leaking test files into `dist/`.                                                                                                                                                                 |
| **Windows `PATH`-Only Binary Resolution (Block 4)**                                         | Resolve `docker.exe` strictly from absolute `process.env.PATH` directories on Windows (`resolveExecutable` in `src/docker/exec.ts`), returning `ENOENT` if absent rather than falling back to `cwd`                                                            | ~25 lines of platform-specific lookup logic shared across `exec.ts` and `extract.ts`, in exchange for blocking Windows `CreateProcess` CWD binary hijacking (rogue `./docker.exe` inside an untrusted folder) and avoiding `.cmd`/`.bat` `EINVAL` errors under `shell: false`.                                       |
| **Mutable Semver Tags in M1 vs. Digests in M2 (Block 4)**                                   | Resolve `<registry>/<slug>:<stack>-<version>` in M1; upgrade `HttpScenarioFetcher` in M2 to resolve immutable `@sha256:` digests from the NestJS catalog API                                                                                                   | M1 trusts the registry tag pointer (no backend API exists yet), in exchange for zero-server local pulls today and cryptographic image pinning as soon as M2 launches.                                                                                                                                                |
| **Detached `up -d` + Host Health Poll (Block 5)**                                           | Boot container detached (`docker compose up -d --no-build`) and poll `manifest.healthcheck.url` from the host (`src/docker/health.ts`) instead of foreground attach or `compose up --wait`                                                                     | ~120 lines of pure HTTP polling logic, in exchange for freeing the user's terminal for `rps repro`/`diff`/`test`, verifying real Windows/WSL2 host port-forwarding, fast crash detection (`isAlive`), and instant `Ctrl+C` cancellation.                                                                             |
| **Default `--no-build` on `rps up` (Block 5)**                                              | Pass `--no-build` by default and require explicit `--build` to rebuild locally                                                                                                                                                                                 | Users editing `Dockerfile` must pass `--build`, in exchange for 2–3s startups from pre-built images instead of accidental 4-minute rebuilds.                                                                                                                                                                         |
| **Manifest-Free `rps down` (Block 5)**                                                      | Require only `docker-compose.yml` (not a valid `assessment.yaml`) for `rps down`                                                                                                                                                                               | Slightly less metadata printed on teardown, in exchange for always letting a candidate stop containers even if they accidentally broke `assessment.yaml`.                                                                                                                                                            |
| **Docker Compose v2 Adapter (`src/docker/compose.ts`, Block 5)**                            | Wrap `docker compose` behind `ComposeClient` using a unified `runCompose()` spec helper + shared `classifyCommonFailure()` from `errors.ts` and shared `src/docker/preflight.ts`                                                                               | Thin adapter layer (~229 lines) + 84-line preflight helper, in exchange for pinned `-f`/`--project-directory`, `lstat` compose-file symlink blocking, zero host shell injection, ANSI-sanitized tail logs, port-conflict hints, and millisecond fake-executor unit tests.                                            |
| **Leave Container on Health Timeout (Block 5)**                                             | On healthcheck timeout or startup crash, leave the container in place and print the last 25 sanitized log lines instead of auto-running `rps down`                                                                                                             | User must run `rps down` to tear down a failed start, in exchange for preserving full `docker compose logs` for debugging and not killing slow cold first boots mid-migration.                                                                                                                                       |
| **Isolated Ephemeral Grader Containers (`compose run --rm --no-deps --no-ports`, Block 6)** | Run each grading suite in its own ephemeral container (`runOneShot`) with both in-container `timeout -k 2` and host `spawnCommand` timeout instead of `compose exec` inside the live dev container                                                             | ~0.5s container boot overhead per suite, in exchange for working whether `rps up` is running or stopped, zero port conflicts (`--no-ports`), and guaranteed Linux PID-namespace cleanup so hanging or crashing suites never leak zombies or poison later suites.                                                     |
| **Zero `blueprint.json` Coupling in Grader (Block 6)**                                      | Drive `rps test` strictly from `assessment.yaml` + `.grader/.integrity.json` + discovered `.grader/` task suites (distributing 100 pts evenly); verify `blueprintContractHash` only when both `.integrity.json` includes it and `blueprint.json` exists        | Equal task weights when authoring metadata is absent, in exchange for clean runtime/authoring decoupling and full backward compatibility.                                                                                                                                                                            |
| **Atomic `.grader/.last-report.json` + Diff Exclusion (Block 7)**                           | Persist the latest `GraderReport` atomically via sibling temp file + `rename` inside `.grader/` (best-effort warning on write failure so test output is never hidden), and add `.grader/.last-report.json` + `.grader/.attempt.json` to `IGNORED_REL_FILES` in `workspace/walk.ts` | Keeps only the latest run locally (no multi-attempt history DB in M1), in exchange for instant offline `rps report`, clean `rps diff`/`rps reset`, and zero `.integrity.json` collisions.                                                                                                                          |
| **Keep `difficulty` Only in YAML + Local Performance Rating (Block 7)**                     | Keep `difficulty: entry \| junior \| mid \| senior` unchanged in `assessment.yaml`; compute single-attempt Grade (`S`–`F`) and Codeforces-style Performance Rating (`rating.ts`) locally from `difficulty` + score + baseline + timebox, deferring user account rating deltas & multi-scenario Elo to the M2 API | All scenarios of the same `difficulty` share one base rating (`1000`/`1200`/`1500`/`1900`) offline in M1, in exchange for zero `@rp-studio/shared` schema churn and clean separation between local estimates and server-authoritative M2 account ratings.                                                          |
| **Defer `rps hint` & `rps debrief` (Block 7)**                                              | Ship `rps report` in Block 7 and move `rps hint` / `rps debrief` to the post-M1 TODO backlog until the authoring pipeline emits `.grader/hints.json` & `.grader/debrief.json` | No CLI hints/debrief in M1, in exchange for YAGNI focus and shipping the Milestone 1 core loop cleanly to CI/npm release (Block 8).                                                                                                                                                                                  |

---

## 2. Planned Candidate Commands

- **Block 3 (Done):** `rp-studio info [dir] [--json] [--registry <url>]` — Load `[dir]/assessment.yaml` via `@rp-studio/shared` and display title, slug, version, difficulty, timebox, XP reward, stack details, healthcheck, commands, and Docker image ref.
- **Block 4 (Done):** `rp-studio pull <slug> --stack=<stack>`, `rp-studio diff`, `rp-studio reset` — Download pre-built scenario image + extract starter workspace, diff edits, and reset cleanly.
- **Block 5 (Done):** `rp-studio up`, `rp-studio down`, `rp-studio repro` — Manage Docker Compose lifecycle, wait for `/api/health`, and run the live reproduction script.
- **Block 6 (Done):** `rp-studio test` — Multi-runner local grader inside isolated containers with fail-closed integrity verification and timeout capture.
- **Block 7 (Done):** `rp-studio report` — Persisted local grading report (`.grader/.last-report.json`), elapsed-time tracking, Grade (`S`–`F`), and Codeforces-style performance rating/rank (`--json` supported).
- **Milestone 2:** `rp-studio login`, `rp-studio submit` — Authenticate and sync verified score & XP online.
- **TODO (Deferred / Post-M1):** `rp-studio hint`, `rp-studio debrief` — Progressive per-task hints and post-attempt learning debrief (deferred until authoring pipeline emits `.grader/hints.json` and `.grader/debrief.json`).

---

## 3. Block 3 Contract (`rp-studio info`)

```text
rp-studio info [dir] [options]
```

| Argument / Flag    | Default             | Description                                                                                           |
| ------------------ | ------------------- | ----------------------------------------------------------------------------------------------------- |
| `[dir]`            | `.`                 | Path to a local scenario directory containing `assessment.yaml`                                       |
| `--json`           | `false`             | Print scenario metadata as formatted JSON instead of human-readable text                              |
| `--registry <url>` | `ghcr.io/rp-studio` | Registry prefix used when computing `imageRef` via `buildImageRef()` (if `manifest.image` is omitted) |

### Exit Codes

- `0` — Valid `assessment.yaml` loaded and printed.
- `1` — Missing `assessment.yaml`, read error, or schema validation failure (prints actionable field-level errors to `stderr`).

---

## 4. Block 3 Step-by-Step Build Plan (Completed)

- [x] **Step 1 — Package Scaffold & `createProgram()`:** `cli/package.json`, `tsconfig.json`, `tsconfig.build.json`, `pnpm install`, `src/index.ts`, `src/cli.ts`, and CLI smoke tests (`src/cli.test.ts`).
- [x] **Step 2 — Manifest Loader & `info` Command:** `src/manifest.ts` (Result pattern) + `src/commands/info.ts` (`runInfo`, `formatScenarioInfo`, `registerInfoCommand`) wired into `src/cli.ts`.
- [x] **Step 3 — Integration Tests, Live Verification & Docs:** Temp-dir Vitest tests (`src/commands/info.test.ts`), live run on `scenarios/clinic-appointment-hardening`, `cli/README.md`, and `cli/ARCHITECTURE.md`.

---

## 5. Block 4 Contract (`rps pull`, `rps diff`, `rps reset`)

### `rps pull`

```text
rps pull <slug> --stack <stack> [options]
```

| Argument / Flag      | Default             | Description                                                             |
| -------------------- | ------------------- | ----------------------------------------------------------------------- |
| `<slug>`             | _(required)_        | Scenario slug (kebab-case, e.g. `clinic-appointment-hardening`)         |
| `--stack <stack>`    | _(required)_        | Backend stack profile: `express`, `nestjs`, `node-http`, `dotnet`, `go` |
| `--version <semver>` | `1.0.0`             | Scenario semver version tag                                             |
| `--dir <path>`       | `./<slug>`          | Target directory to extract the starter workspace into                  |
| `--registry <url>`   | `ghcr.io/rp-studio` | Container registry prefix for M1 `RegistryScenarioFetcher`              |
| `--no-pull`          | `false`             | Skip `docker pull` and use a locally built/cached image directly        |
| `--force`            | `false`             | Allow extracting into a non-empty target directory                      |

### Exit Codes (`rps pull`)

- `0` — Image ready, starter workspace extracted, `assessment.yaml` verified, and starter snapshot saved.
- `1` — Invalid inputs (`slug`/`stack`/`version`/`registry`), non-empty target directory without `--force`, Docker unavailable, pull/extract failure, or missing/invalid extracted `assessment.yaml`.

### `rps diff`

```text
rps diff [dir] [options]
```

| Argument / Flag | Default | Description                                                                           |
| --------------- | ------- | ------------------------------------------------------------------------------------- |
| `[dir]`         | `.`     | Path to a pulled scenario directory containing `.rp-studio/snapshot.json`             |
| `--stat`        | `false` | Show only the changed file summary (`A` / `M` / `D` + counts) without unified patches |
| `--json`        | `false` | Print structured diff payload (`{ dir, changes, totalChanges, files }`) as JSON       |

- Skips patches cleanly for binary files (NUL-byte probe in first 8 KB) and files exceeding `1 MiB` (`MAX_DIFF_FILE_BYTES`).

### `rps reset`

```text
rps reset [dir] [options]
```

| Argument / Flag | Default | Description                                                                             |
| --------------- | ------- | --------------------------------------------------------------------------------------- |
| `[dir]`         | `.`     | Path to a pulled scenario directory containing `.rp-studio/snapshot.json`               |
| `-y, --yes`     | `false` | Confirm overwriting local edits, deleting added files, and wiping runtime `*.db*` files |

- **Fail-closed confirmation:** If the workspace has edits or runtime `*.db*` files and `--yes` is omitted, prints a dry-run preview of all affected files and exits `1` without mutating disk. If already clean, prints confirmation and exits `0`.

### Security, Reliability & Cross-Platform Invariants (`rps pull`)

#### 1. Input & Execution Security

- **Command Injection Prevention:** Every subprocess uses `spawn("docker", [...args], { shell: false })` — bypassing `cmd.exe` and `/bin/sh` so metacharacters (`&&`, `|`, `;`, `$(...)`, `%VAR%`) can never execute shell commands.
- **CLI Argument Injection Defense-in-Depth:**
  - `src/fetcher.ts` strictly validates `slug` (`slugSchema` from `@rp-studio/shared`: lowercase kebab-case only, blocking `../`, `/`, `:`, uppercase, and leading `-`), `stack` (strict 5-stack allow-list), `version` (`versionSchema` strict semver, using `!== undefined` instead of `||` so `--version ""` fails closed), and `registry` (segment-by-segment OCI validation rejecting `http://`/`https://`, leading `-`, `..`, uppercase paths, `@` digests, extra `:`, whitespace, and ports outside `1–65535`).
  - `src/docker/errors.ts` independently provides `validateImageRefArg()` (called by `client.ts` before spawning `docker image inspect` or `docker pull`), rejecting empty strings, leading `-`, whitespace, and ASCII control characters (`\x00-\x1f`, `\x7f`) so future callers cannot bypass `fetcher.ts`.
- **Terminal / Log Injection Prevention:** `validateImageRefArg()` formats rejected values with `JSON.stringify(imageRef)` and `summarizeStderr()` strips CSI/OSC ANSI escape sequences and control characters before returning concise 2-line / 240-char summaries so embedded ANSI escapes (`\x1b[...]`), `\r`, or `\n` cannot forge or corrupt terminal output.
- **Windows CWD Binary Hijacking Prevention:** On Windows, `CreateProcess` searches the current working directory before `PATH` for unqualified binary names. `resolveExecutable()` in `src/docker/exec.ts` walks `process.env.PATH`, strips optional quotes, skips empty/relative entries (`!path.isAbsolute(dir)`), and checks `statSync(candidate).isFile()` for `<command>.exe` (never `.cmd`/`.bat`, which Node blocks under `shell: false` per CVE-2024-27980). If absent from `PATH`, it returns `ENOENT` directly without falling back to `cwd`. Exported so `extract.ts` and Block 5 `compose.ts` inherit the same guarantee.
- **Prototype-Key & Compile-Time Stack Safety:** `isStackProfile()` uses `Object.prototype.hasOwnProperty.call(STACK_PROFILE_MAP, value)` so keys like `"toString"`, `"constructor"`, or `"__proto__"` always return `false`. Typing `STACK_PROFILE_MAP` as `Record<StackProfile, true>` forces a compile error if `@rp-studio/shared` adds a new stack profile.
- **Credential & Privilege Hygiene:** Registry auth is delegated to Docker's own credential helpers (`docker login` / OS keychain) — tokens never enter CLI memory, `argv`, or logs. `docker/client.ts` only invokes read/download commands (`info`, `image inspect`, `pull`), never `--privileged` or host mounts.
- **Supply-Chain Pinning Path:** M1 pulls mutable semver tags (`<slug>:<stack>-<version>`); M2's `HttpScenarioFetcher` upgrades to immutable `@sha256:` digests issued by the platform API.

#### 2. Process Lifecycle, Streams & Cross-Platform Reliability

- **OS Pipe-Buffer Deadlock Prevention:** `CommandExecOptions` exposes an intent-based `mode: "capture-stderr" | "inherit"` (making broken `stdio` combinations unrepresentable in TypeScript). `"capture-stderr"` maps to `stdio: ["ignore", "ignore", "pipe"]` so chatty `stdout` from `docker info` / `docker image inspect` is discarded at the OS level and can never fill the 4–64 KB OS pipe buffer.
- **Bounded `stderr` Capture (8 KB Cap):** `spawnCommand()` stores at most `MAX_CAPTURED_STDERR_BYTES` (`8_192` bytes) of `stderr`, while keeping its `data` listener attached past the cap so the pipe keeps draining and never stalls the child process.
- **Timeouts, Zombie Cleanup & Event Races:** Fast daemon RPCs (`checkDaemon`, `imageExists`) enforce `DEFAULT_DOCKER_CHECK_TIMEOUT_MS` (`10_000 ms`), escalating `SIGTERM` → `2s` `.unref()` grace timer → `SIGKILL`. A single `settled`-guarded `finish()` clears all timers and prevents `error` + `close` double-resolution races. `windowsHide: true` prevents blank console flashes on Windows.
- **Clean `Ctrl+C` (`SIGINT`) Handling:** `pullImage` runs with `mode: "inherit"` and no short timeout (large image downloads vary by bandwidth). Capturing `signal: NodeJS.Signals | null` lets `client.ts` report `SIGINT` / exit code `130` as a clean `"cancelled"` outcome rather than a generic failure.
- **Docker Version Drift & Diagnostic Clarity:** Minimum supported runtime is **Docker 20.10+** (`--pull=never`; Compose v2 in Block 5). `checkDaemon()` surfaces trimmed `stderr` so Linux `/var/run/docker.sock` permission errors, Docker Desktop cold-start errors, and CLI-vs-daemon API version mismatches show their real root cause. `imageExists()` returns a typed `ImageExistsResult` (`{ ok: true; exists: boolean } | DockerClientFailure`) using resilient `stderr` matching so a stopped daemon is never mistaken for "image not cached." _(Note: Apple Silicon Macs run `linux/amd64` images via Rosetta/QEMU until multi-arch builds are added in Block 8.)_

#### 3. Hardened Workspace Extraction & Atomic Staging (Steps 2B & 3)

- **Container Lockdown During Extraction (Step 2B):** `docker run --rm --pull=never --network=none --read-only --entrypoint tar <imageRef> -cf - --exclude=... -C /app .` guarantees zero app code runs (`CMD`/`ENTRYPOINT` overridden), zero network pulls or outbound traffic occur, rootfs is read-only, and no stopped containers remain.
- **Archive Security (Step 2B):** Node's `tar` v8 (`extract` with `strict: true`, `preservePaths: false`, `preserveOwner: false`) runs an `onEntry` gate before any byte touches disk: blocks NUL bytes, POSIX/Windows absolute paths, and `..` Tar-Slip segments; enforces a strict entry allow-list (`File`, `OldFile`, `Directory` only — rejecting `SymbolicLink`, `Link`, devices, and FIFOs loudly instead of silently skipping); caps total entries (`5,000`) and extracted bytes (`100 MiB`); coordinates child exit + stream abort (immediately killing the child on security abort so pipes never hang); rejects empty extractions (`0` files); and preserves Linux `LF` line endings across bind mounts.
- **Crash-Safe Sibling Staging (Step 3):** `withSiblingStage()` (`src/staging.ts`) extracts into a hidden `.rp-studio-pull-*` folder in `path.dirname(targetDir)` (same drive/filesystem as `targetDir`, avoiding Windows and Linux `EXDEV: cross-device link not permitted` errors from `os.tmpdir()`), validates `assessment.yaml` **before** touching `targetDir`, commits via atomic rename (or backup-and-swap with rollback under `--force`), blocks root/`cwd`/ancestor/symlink/file targets (case-insensitively on `win32` and `darwin`), and cleans up in `finally` on any failure.

### Block 4 Step-by-Step Build Plan (Completed — `feat/cli-pull`)

- [x] **Step 1 — `ScenarioFetcher` (`src/constants.ts`, `src/fetcher.ts`, `tests/fetcher.test.ts`):** Pure input validation (`slug`, `stack`, `version`, `registry`) + `ScenarioFetcher` interface + M1 `RegistryScenarioFetcher`.
- [x] **Step 2A — Docker CLI Client (`src/docker/exec.ts`, `src/docker/errors.ts`, `src/docker/client.ts` + paired tests):**
  - [x] Chunk 1: Result types (`DockerClientResult`, `ImageExistsResult`), intent-based `CommandExecOptions`, `validateImageRefArg` (`JSON.stringify` log-injection fix), cast-free `getErrnoCode`.
  - [x] Chunk 2: `resolveExecutable` (Windows CWD hijack protection) + `spawnCommand` (`shell: false`, deadlock-free `stdio`, bounded 8 KB `stderr`, `SIGTERM → SIGKILL` escalation, `windowsHide`).
  - [x] Chunk 3: Split cleanly into `exec.ts` (OS I/O + shared `createStderrCollector` / `killChildWithGrace`), `errors.ts` (pure validation, ANSI-safe `summarizeStderr`, two-step daemon-vs-not-found classifier, cross-platform `Ctrl+C` detection), and `client.ts` (`createDockerClient`, `defaultDockerClient`) + 30 unit tests across `tests/docker/{exec,errors,client}.test.ts`.
- [x] **Step 2B — Workspace Tar Extractor (`src/docker/tar.ts`, `src/docker/extract.ts` + `tests/docker/{tar,extract}.test.ts`):** Locked-down `docker run --rm --pull=never --network=none --read-only --entrypoint tar` + `tar` v8 `extractTarStream` with strict `File`/`OldFile`/`Directory` allow-list, Tar-Slip/absolute path guards, `5,000` entry & `100 MiB` caps, early-abort child kill, and 13 real tar/process tests (all CLI tests moved cleanly to `cli/tests/`).
- [x] **Step 3 — `rps pull` Command (`src/lib/utils.ts`, `src/workspace/staging.ts`, `src/commands/pull.ts` + `tests/workspace/staging.test.ts`, `tests/commands/pull.test.ts`):** Fail-closed target dir guard (`--force`, blocks root/`cwd`/symlinks/files), Execute-Around `withSiblingStage()` with backup-swap rollback (`EXDEV`-safe), `assertOk` narrowing in `runPull()`, post-extract `loadManifest`, wired into `src/cli.ts`, organized into 4 domain folders.
- [x] **Step 4 — Starter Snapshot Engine (`src/workspace/{walk,snapshot,reset}.ts` + `tests/workspace/{snapshot,reset}.test.ts`):** `.rp-studio/starter/` copy + SHA-256 `.rp-studio/snapshot.json` (ignoring `.git`, `node_modules`, build dirs, `*.db*`), strict traversal/symlink guards, `scanWorkspaceChanges()`, `resetWorkspace()` (restores files, removes added files & empty dirs, wipes `*.db*` with `EBUSY` hint), wired as 1 line inside `rps pull`'s `withSiblingStage()`.
- [x] **Step 5 — `rps diff` & `rps reset` Commands (`src/workspace/diff.ts`, `src/commands/{diff,reset}.ts` + `tests/workspace/diff.test.ts`, `tests/commands/{diff,reset}.test.ts`):** Unified diffs via `diff` (`createTwoFilesPatch`) with binary/1 MiB guards, `--stat`/`--json` modes, fail-closed `rps reset` preview requiring `--yes`, wired into `src/cli.ts`, full monorepo build & tests passing.

---

## 6. Block 5 Contract (`rps up`, `rps down`, `rps repro`)

### `rps up`

```text
rps up [dir] [options]
```

| Argument / Flag | Default | Description                                                                                                 |
| --------------- | ------- | ----------------------------------------------------------------------------------------------------------- |
| `[dir]`         | `.`     | Path to a pulled scenario directory containing `assessment.yaml` and `docker-compose.yml`                   |
| `--build`       | `false` | Rebuild the scenario Docker image before starting (defaults to `--no-build` to boot fast from pulled image) |

- Preflights Docker daemon (`docker info`) and Compose v2 (`docker compose version`), starts detached (`up -d --no-build` or `--build`), polls `manifest.healthcheck.url` (`http://localhost:3001/api/health`) until HTTP `2xx`, detects immediate container crashes via `isServiceRunning()`, tails sanitized logs on failure, and prints the ready React UI & API URLs.

### `rps down`

```text
rps down [dir] [options]
```

| Argument / Flag | Default | Description                                                                              |
| --------------- | ------- | ---------------------------------------------------------------------------------------- |
| `[dir]`         | `.`     | Path to a pulled scenario directory containing `docker-compose.yml`                      |
| `--volumes`     | `false` | Also remove anonymous volumes (such as `/app/node_modules`) via `docker compose down -v` |

- Runs `docker compose down --remove-orphans` (idempotent; does not require `assessment.yaml` to be valid so broken workspaces can always be stopped cleanly).

### `rps repro`

```text
rps repro [dir]
```

- Loads `manifest.commands.repro`, verifies the `app` service is currently running (failing with `"Run rps up first"` if stopped), and streams `docker compose exec -T app sh -c <commands.repro>` directly to the terminal, forwarding the repro script's exact exit code (`0` = fixed, non-zero = bug reproduced).

### Security & Cross-Platform Invariants (Block 5)

- **SSRF Prevention (`src/docker/health.ts`):** `validateHealthcheckUrl()` allows only `http:`/`https:` on loopback hosts (`localhost`, `127.0.0.1`, `[::1]`) — blocking `file://`, cloud metadata (`169.254.169.254`), external hosts, and `0.0.0.0` (which fails on Windows `fetch`).
- **Pinned Compose Project & Service Validation (`src/docker/compose.ts`):** Always passes `-f <dir>/docker-compose.yml --project-directory <dir>` (never walks up parent folders), validates service names against `/^[a-z0-9][a-z0-9_-]*$/i`, uses `shell: false` (zero host shell injection), and passes `-T` to `docker compose exec` so non-TTY Windows PowerShell pipes & CI never fail.
- **Bounded Output Capture (`src/docker/exec.ts`):** Intent-based `"capture-output"` mode caps both `stdout` and `stderr` at `16 KiB` while continuously draining pipes; `getServiceLogs()` strips ANSI/OSC escapes before printing crash diagnostics.
- **Socket & Signal Hygiene (`src/docker/health.ts`):** Cancels `response.body` on every probe (prevents Undici socket leaks), bounds each probe with `AbortSignal.any([signal, AbortSignal.timeout(...)])`, and cleans up temporary `SIGINT` listeners in `finally`.

### Block 5 Step-by-Step Build Plan (Completed — `feat/cli-runtime`)

- [x] **Step 5A — Compose v2 Adapter, Preflight & Health Poller (`src/docker/{exec,errors,health,compose,preflight}.ts` + `src/lib/stage.ts` + paired tests):** Added `cwd` + bounded `"capture-output"` mode to `exec.ts`, generalized `classifyCommonFailure()` & `isInterruptedResult()` in `errors.ts`, built SSRF-safe `waitForHealth()`, `ComposeClient` adapter (unified `runCompose()` spec helper), `ensureComposeFile()`/`ensureComposeReady()` preflight, and shared `createStageGuard<S>()`.
- [x] **Step 5B — `rps up`, `rps down`, `rps repro` Commands (`src/commands/{up,down,repro}.ts` + tests + `src/cli.ts` wiring):**
  - [x] `rps up [dir] [--build]` (`src/commands/up.ts` + `tests/commands/up.test.ts`).
  - [x] `rps down [dir] [-v, --volumes]` (`src/commands/down.ts` + `tests/commands/down.test.ts`).
  - [x] `rps repro [dir]` (`src/commands/repro.ts` + `tests/commands/repro.test.ts`) + `tests/cli.test.ts` `--help` coverage + full monorepo build & tests passing.

---

## 7. Block 6 Contract (`rps test`)

```text
rps test [dir] [options]
```

| Argument / Flag  | Default | Description                                                                                            |
| ---------------- | ------- | ------------------------------------------------------------------------------------------------------ |
| `[dir]`          | `.`     | Path to a pulled scenario directory containing `assessment.yaml`, `docker-compose.yml`, and `.grader/` |
| `--json`         | `false` | Print structured `GraderReport` JSON payload (consumed by Block 7 `rps report`)                        |
| `--timeout <ms>` | `30000` | Per-suite timeout in milliseconds (`1000`–`300000`)                                                    |

### Grading Pipeline & Invariants

1. **Fail-Closed Integrity (`src/grader/integrity.ts`):** Verifies `.grader/.integrity.json` via `lstat` (blocks symlinks), strict POSIX path containment (`..`/absolute/drive-letter rejection), SHA-256 checksums for every sealed file, and optional `blueprintContractHash`. Any missing, corrupt, or tampered file immediately fails closed (`score: 0/100`, `passed: false`, zero suites executed).
2. **Multi-Runner Strategy (`src/grader/{runners,parsers}.ts`):** Compile-time exhaustive `Record<GraderTestRunner, TestRunnerAdapter>` supporting `node:test` (TAP), `jest` (JSON), `vitest` (JSON), `dotnet-test`, and `go-test` (NDJSON). Validates every discovered suite filename against `/^[a-zA-Z0-9._/-]+$/`.
3. **Isolated Execution & Double Timeout (`src/grader/engine.ts` + `docker/compose.ts`):** Each suite runs inside `docker compose run --rm --no-deps --no-ports -T app sh -c "timeout -k 2 <sec> ..."` with a 64 KiB bounded draining collector and host timeout (`timeoutMs + 5s`), classifying every suite as `pass`, `fail`, `crash`, or `timeout` with ANSI-stripped failure/crash snippets.

### Block 6 Step-by-Step Build Plan (Completed — `feat/cli-grader`)

- [x] **Step 6A — Grader Types & Integrity Verifier (`src/grader/{types,integrity}.ts` + `tests/grader/integrity.test.ts`):** `GraderReport`/`SuiteResult` contracts derived from `@rp-studio/shared` + fail-closed `.integrity.json` SHA-256 verifier.
- [x] **Step 6B — 5-Runner Parsers & Adapters (`src/grader/{parsers,runners}.ts` + `tests/grader/runners.test.ts`):** Pure TAP, Jest/Vitest JSON, dotnet-test, and Go NDJSON parsers + `classifySuiteExecution()` (`pass`/`fail`/`crash`/`timeout`) + `timeout -k 2` command builders.
- [x] **Step 6C — Grader Engine & `rps test` (`src/docker/compose.ts` `runOneShot`, `src/grader/engine.ts`, `src/commands/test.ts`, `src/cli.ts` + paired tests):** Isolated ephemeral suite runs, 100-pt scoring, `--json`/`--timeout` CLI flags, full monorepo build & tests passing.

---

## 8. Block 7 Contract (`rps report`)

```text
rps report [dir] [options]
```

| Argument / Flag | Default | Description |
|---|---|---|
| `[dir]` | `.` | Path to a pulled scenario directory containing `.grader/.last-report.json` |
| `--json` | `false` | Print the persisted `GraderReport` merged with its computed `evaluation` (`{ ...report, evaluation }`) as JSON |

### Persistence, Timing & Codeforces Performance Rating
1. **Elapsed Time (`src/grader/report.ts`):** `computeElapsedMinutes()` checks `.grader/.attempt.json` (`startedAt`) first, falls back to `.rp-studio/snapshot.json` (`createdAt`), clamps negative clock skew to `0`, and returns `null` (`N/A`) when neither exists.
2. **Atomic Persistence & Symlink Hardening (`src/grader/report.ts` + `report-parser.ts`):** `saveLastReport()` and `loadLastReport()` verify both `.grader/` and `.grader/.last-report.json` via `lstat` (blocking symlinks/non-regular files), write atomically via `.last-report-<uuid>.tmp` + `rename`, and fail closed on corrupt JSON or invalid schemas.
3. **Grade & Codeforces Performance Rating (`src/grader/rating.ts`):** Pure `evaluateAttemptRating(report)` maps `difficulty` (`entry: 1000`, `junior: 1200`, `mid: 1500`, `senior: 1900`), score (`-6`/missing `%`), timebox speed bonus/overtime penalty (`±200` cap), and baseline regression cap (`D`, `-200`) to a letter grade (`S`/`A`/`B`/`C`/`D`/`F`) and Codeforces rank band (`Unrated`, `Newbie`, `Pupil`, `Specialist`, `Expert`, `Candidate Master`, `Master`). Official account rating deltas are computed server-side in Milestone 2 API.

### Block 7 Step-by-Step Build Plan (Completed — `feat/cli-report`)

- [x] **Step 7A — Grade & Codeforces Performance Rating (`src/grader/{types,rating}.ts` + `tests/grader/rating.test.ts`):** Pure attempt rating & rank band evaluator.
- [x] **Step 7B — Atomic Report Persistence & Elapsed Time (`src/grader/{report-parser,report}.ts`, `src/workspace/walk.ts` + `tests/grader/report.test.ts`):** Symlink-hardened atomic `.grader/.last-report.json` I/O, cast-free JSON validation, `.attempt.json` → `snapshot.json` timing, and `rps diff`/`rps reset` exclusion.
- [x] **Step 7C — `rps report` Command & Engine Wiring (`src/grader/engine.ts`, `src/commands/{test,report}.ts`, `src/cli.ts` + paired tests):** Scorecard table, `--json`, best-effort save in `rps test`, full monorepo build & tests passing.

---

## 9. Cross-Platform Support Matrix (Windows, macOS, Linux)

| Concern               | Windows (`win32`)                                                                                                        | macOS (`darwin`)                                             | Linux (`linux`)                                                                                        | Implementation                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| **Process Spawn**     | `PATH`-only `.exe` lookup (blocks CWD hijack & `.cmd`/`.bat` `EINVAL`), `windowsHide: true`                              | Standard POSIX `execvp`                                      | Standard POSIX `execvp`                                                                                | `resolveExecutable()` + `spawn(..., { shell: false })` (`src/docker/exec.ts`)                  |
| **Daemon & `Ctrl+C`** | Named pipe (`//./pipe/...`), `0xC000013A` exit code                                                                      | Unix socket, `SIGINT` / `130`                                | `/var/run/docker.sock` (`permission denied`), `SIGINT` / `130`                                         | `isImageNotFoundResult()` & `isInterruptedResult()` (`src/docker/errors.ts`)                   |
| **Compose & Health**  | `-T` avoids PowerShell TTY errors; loopback-only `fetch` avoids `0.0.0.0` `ECONNREFUSED` and verifies WSL2 port relay    | Identical Compose v2 + loopback `fetch`                      | Identical Compose v2 + loopback `fetch`                                                                | `createComposeClient()` (`src/docker/compose.ts`) & `waitForHealth()` (`src/docker/health.ts`) |
| **Tar Extraction**    | Avoids `bsdtar` vs Git Bash GNU `tar` conflicts, drive-letter host-parse bugs, and symlink `EPERM`; preserves Linux `LF` | Identical Node `tar` v8 behavior                             | `preserveOwner: false` ensures files belong to current user (never `root:root`)                        | `extractTarStream()` (`src/docker/tar.ts`)                                                     |
| **Staging & Paths**   | Same-drive sibling staging avoids `EXDEV`; case-insensitive `cwd` guard                                                  | Same-FS sibling staging; case-insensitive `cwd` guard (APFS) | Same-FS sibling staging avoids `/tmp` (`tmpfs`) → `/home` (`ext4`) `EXDEV`; case-sensitive `cwd` guard | `validateTargetDir()` & `withSiblingStage()` (`src/workspace/staging.ts`)                      |
| **CLI Bin Name**      | `rps` / `rp-studio` avoids PowerShell's `rp -> Remove-ItemProperty` alias                                                | `rps` / `rp-studio`                                          | `rps` / `rp-studio`                                                                                    | `cli/package.json`                                                                             |

### Known Platform Caveats

- **Apple Silicon (`arm64` / M1–M4):** Currently runs `linux/amd64` scenario images via Rosetta 2 / QEMU emulation inside Docker Desktop / OrbStack until multi-arch (`linux/amd64,linux/arm64`) builds ship in **Block 8**.
- **CI Matrix (Block 8):** Automated GitHub Actions verification across `windows-latest`, `macos-latest`, and `ubuntu-latest` will gate the public npm release.
