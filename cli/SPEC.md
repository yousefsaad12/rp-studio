# `@rp-studio/cli` — Candidate CLI Specification

> **Scope:** Public, candidate-facing CLI (`rp-studio`) for inspecting, pulling, running, testing, and submitting RP Studio scenarios (**Blocks 3–8** and **Milestone 2**).
>
> **Boundary (Maintainer Split):** Scenario packaging and Docker image building (`pack`) live in the private maintainer package **`@rp-studio/packager`** (`packager/SPEC.md`). `@rp-studio/cli` stays strictly candidate-focused so `--help` and the published npm binary never expose internal authoring/publishing workflows.

---

## 1. Locked-In Architecture Decisions (Mini-ADRs)

| Decision | Chosen Approach | Tradeoff Accepted |
|---|---|---|
| **Modular Command Structure** | One module per command under `src/commands/` (`info.ts`, later `pull.ts`, `up.ts`, `test.ts`, ...) wired into a thin `src/cli.ts` (`createProgram()`) | Extra folder upfront in Block 3, in exchange for clean isolation as the CLI grows to 10+ commands across Blocks 3–7. |
| **Pure `@rp-studio/shared` Boundary** | Keep `src/manifest.ts` filesystem I/O inside `cli/` instead of moving `node:fs/promises` into `@rp-studio/shared` | ~50 lines of `readFile` + `ENOENT` handling repeated from `packager/`, in exchange for keeping `@rp-studio/shared` 100% browser-safe for future `web/`. |
| **Machine-Readable Output** | `rp-studio info [dir]` prints a clean human summary by default, plus optional `--json` flag | ~5 extra lines in `commands/info.ts`, in exchange for scriptable/testable JSON output. |
| **Safe Testable Exit Handling** | Separate `src/index.ts` (executable entrypoint) from `createProgram()` (`src/cli.ts`) and set `process.exitCode = 1` instead of calling `process.exit(1)` | Slightly more boilerplate than top-level `program.parse()`, in exchange for fast, isolated Vitest tests that never kill the test worker. |
| **Public npm Hygiene & Safe Bin Alias** | Omit `"private": true`, set `"files": ["dist"]`, `"bin": { "rps": "./dist/index.js", "rp-studio": "./dist/index.js" }`, and exclude `*.test.ts` via `tsconfig.build.json` | Requires disciplined build config from Day 1, in exchange for short `rps` ergonomics + unambiguous `rp-studio` fallback. We intentionally avoided `rp` because Windows PowerShell has a built-in `rp -> Remove-ItemProperty` alias that shadows external binaries. |
| **Runtime Version & Built-in Defaults** | Read CLI version from `../package.json` via `import.meta.url` (avoiding `TS6059` under `rootDir: "src"`), and keep public defaults (`DEFAULT_REGISTRY`, `MANIFEST_FILENAME`) as constants instead of `.env` | Assumes `src/cli.ts` and `dist/cli.js` stay 1 level below `package.json`, in exchange for zero version drift, zero-config CLI UX, and no `.env` collision with scenario apps in `cwd`. |
| **Filtered `tar` Stream Extraction (Block 4)** | Stream `/app` out of the image via `docker run --rm --entrypoint tar <image> -cf - --exclude=node_modules ... -C /app .` and extract cleanly on the host | Assumes our Debian-based dev images include `tar` (all 5 profiles do), in exchange for `<1s` extraction with zero Linux `node_modules/` pollution on the host. |
| **Offline Starter Snapshot (Block 4)** | Store clean starter files in `.rp-studio/starter/` plus SHA-256 hashes in `.rp-studio/snapshot.json` | Uses ~1–2 MB extra disk per scenario, in exchange for fast, offline, git-free `rps diff` and `rps reset` that never collide with a candidate's own `.git/`. |
| **Swappable `ScenarioFetcher` (Block 4)** | Small `ScenarioFetcher` interface (Strategy/Adapter) with M1 `RegistryScenarioFetcher` resolving `<registry>/<slug>:<stack>-<version>` | One extra file (`src/fetcher.ts`) today, in exchange for dropping in M2's `HttpScenarioFetcher` (NestJS catalog API) without rewriting `commands/pull.ts`. |
| **Wrap `docker` CLI vs. `dockerode` (Block 4)** | Spawn official `docker` CLI via `spawn("docker", args, { shell: false })` instead of calling the Docker Engine HTTP API directly | Slightly higher per-call overhead than raw socket HTTP, in exchange for automatic OS credential helpers (`docker login`), Docker Desktop/Colima/OrbStack contexts, proxy support, and native pull progress bars. *Revisit in M3* for the hosted Linux gVisor judge worker. |
| **Split `src/docker/` Modules (Block 4)** | Separate `src/docker/client.ts` (`info`, `image inspect`, `pull`) from `src/docker/extract.ts` (tar stream extraction + archive security) | One extra subfolder now, in exchange for strict SRP, independent unit tests (mocked exec vs. real in-memory tar streams), and a clean home for `src/docker/compose.ts` in Block 5. |
| **Host Tar Extraction via `tar` Package (Block 4)** | Pipe `docker run --entrypoint tar` `stdout` into the `tar` npm package instead of host `tar` binary | Adds one zero-native-addon runtime dependency (`tar`), in exchange for identical Windows/macOS/Linux behavior, built-in Tar-Slip protection, symlink rejection, and tar-bomb byte/file limits. |
| **Atomic Sibling Staging (Block 4)** | Extract into a temporary staging dir in `path.dirname(targetDir)` and rename into place on success | Slightly more filesystem logic in `commands/pull.ts`, in exchange for never leaving half-extracted broken directories on crash/`Ctrl+C` and avoiding Windows `EXDEV` cross-drive rename errors (which happen when staging in `os.tmpdir()`). |

---

## 2. Planned Candidate Commands

- **Block 3 (Current):** `rp-studio info [dir] [--json] [--registry <url>]` — Load `[dir]/assessment.yaml` via `@rp-studio/shared` and display title, slug, version, difficulty, timebox, XP reward, stack details, healthcheck, commands, and Docker image ref.
- **Block 4:** `rp-studio pull <slug> --stack=<stack>`, `rp-studio diff`, `rp-studio reset` — Download pre-built scenario image + extract starter workspace, diff edits, and reset cleanly.
- **Block 5:** `rp-studio up`, `rp-studio down`, `rp-studio repro` — Manage Docker Compose lifecycle, wait for `/api/health`, and run the live reproduction script.
- **Block 6:** `rp-studio test` — Multi-runner local grader inside the container with integrity verification and timeout capture.
- **Block 7:** `rp-studio report`, `rp-studio hint`, `rp-studio debrief` — Scorecard persistence, progressive hints, and post-attempt debrief.
- **Milestone 2:** `rp-studio login`, `rp-studio submit` — Authenticate and sync verified score & XP online.

---

## 3. Block 3 Contract (`rp-studio info`)

```text
rp-studio info [dir] [options]
```

| Argument / Flag | Default | Description |
|---|---|---|
| `[dir]` | `.` | Path to a local scenario directory containing `assessment.yaml` |
| `--json` | `false` | Print scenario metadata as formatted JSON instead of human-readable text |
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

| Argument / Flag | Default | Description |
|---|---|---|
| `<slug>` | *(required)* | Scenario slug (kebab-case, e.g. `clinic-appointment-hardening`) |
| `--stack <stack>` | *(required)* | Backend stack profile: `express`, `nestjs`, `node-http`, `dotnet`, `go` |
| `--version <semver>` | `1.0.0` | Scenario semver version tag |
| `--dir <path>` | `./<slug>` | Target directory to extract the starter workspace into |
| `--registry <url>` | `ghcr.io/rp-studio` | Container registry prefix for M1 `RegistryScenarioFetcher` |
| `--no-pull` | `false` | Skip `docker pull` and use a locally built/cached image directly |
| `--force` | `false` | Allow extracting into a non-empty target directory |

### Exit Codes (`rps pull`)
- `0` — Image ready, starter workspace extracted, `assessment.yaml` verified, and starter snapshot saved.
- `1` — Invalid inputs (`slug`/`stack`/`version`/`registry`), non-empty target directory without `--force`, Docker unavailable, pull/extract failure, or missing/invalid extracted `assessment.yaml`.

### Security & Cross-Platform Invariants (`rps pull`)
- **Minimum Runtime:** Docker 20.10+ (supports `docker run --pull=never`; Block 5 requires Compose v2).
- **Injection Defense-in-Depth:** `spawn("docker", args, { shell: false })` everywhere; `fetcher.ts` strictly validates `slug`/`stack`/`version`/`registry`, and `docker/client.ts` independently rejects empty, whitespace/control-char, or leading-`-` `imageRef` arguments.
- **No Pipe Deadlocks & Bounded Memory:** Non-interactive commands (`docker info`, `docker image inspect`) use `stdio: ["ignore", "ignore", "pipe"]` (discarding `stdout` at the OS level so buffers never deadlock) and cap captured `stderr` at 8 KB.
- **Clean Signals & Timeouts:** `checkDaemon` and `imageExists` enforce a `10s` timeout (`SIGTERM` → `2s` → `SIGKILL`) with timer cleanup and `windowsHide: true`; `pullImage` has no short timeout and handles `SIGINT` (`Ctrl+C`) as a clean cancellation.
- **Resilient `imageExists`:** Distinguishes "not cached locally" (resilient `stderr` pattern across Docker/Podman versions) from daemon-down / permission-denied / API-mismatch errors.
- **Hardened Extraction (Step 2B):** `docker run --rm --pull=never --network=none --read-only --entrypoint tar`, rejecting symlinks/hardlinks, blocking `..`/absolute Tar-Slip paths, and enforcing max extracted bytes/files (tar-bomb cap).

### Block 4 Step-by-Step Build Plan (In Progress — `feat/cli-pull`)

- [x] **Step 1 — `ScenarioFetcher` (`src/constants.ts`, `src/fetcher.ts`, `src/fetcher.test.ts`):** Pure input validation (`slug`, `stack`, `version`, `registry`) + `ScenarioFetcher` interface + M1 `RegistryScenarioFetcher`.
- [ ] **Step 2A — Docker CLI Client (`src/docker/client.ts` + `src/docker/client.test.ts`):** Safe `spawnCommand` (`shell: false`, timeout escalation, bounded `stderr`, `SIGINT` handling) + `checkDaemon`, `imageExists`, `pullImage`.
- [ ] **Step 2B — Workspace Tar Extractor (`src/docker/extract.ts` + `src/docker/extract.test.ts`):** Filtered `tar` stream via hardened `docker run --entrypoint tar` + `tar` npm extractor with Tar-Slip/symlink/tar-bomb guards.
- [ ] **Step 3 — `rps pull` Command (`src/commands/pull.ts` + `src/commands/pull.test.ts`):** Target dir guard (`--force`), sibling staging (`EXDEV`-safe), orchestrate fetcher → Docker → post-extract `loadManifest`, wire into `src/cli.ts`, and verify live against `clinic-appointment-hardening`.
- [ ] **Step 4 — Starter Snapshot Engine (`src/snapshot.ts` + `src/snapshot.test.ts`):** `.rp-studio/starter/` copy + SHA-256 `.rp-studio/snapshot.json` + diff & reset primitives, wired into `rps pull`.
- [ ] **Step 5 — `rps diff` & `rps reset` Commands + Docs:** Wire commands into `src/cli.ts`, run full E2E verification, update `README.md`, `ARCHITECTURE.md`, and `SPEC.md`.
