# `@rp-studio/cli` — Architecture & Build Log

> Living architecture doc for the candidate-facing CLI (`rps` / `rp-studio`). Updated as each build step lands.
>
> For locked-in Mini-ADRs, security invariants, and command contracts, see [SPEC.md](./SPEC.md).

---

## 1. What This Package Does

`@rp-studio/cli` (`rps` / `rp-studio`) is the public CLI candidates install and run locally to inspect (`info`), pull (`pull`), diff/reset (`diff`/`reset`), run (`up`/`down`/`repro`), and grade (`test`/`report`) RP Studio backend engineering scenarios.

---

## 2. High-Level Architecture (Pure Core, Imperative Shell)

Each command lives in its own module under `src/commands/` and composes focused, testable core/adapter modules (`src/manifest.ts`, `src/fetcher.ts`, `src/docker/*`) while keeping `@rp-studio/shared` 100% pure and browser-safe.

```mermaid
flowchart LR
  Entry["Composition Root\n(src/index.ts)"]
  CLI["Program Factory\n(src/cli.ts: createProgram)"]

  InfoCmd["commands/info.ts\n(runInfo, formatScenarioInfo)"]
  PullCmd["commands/pull.ts\n(runPull, formatPullSuccess)"]
  Staging["Atomic Staging (I/O)\n(src/staging.ts)"]

  Manifest["Manifest Loader (I/O)\n(src/manifest.ts)"]
  Fetcher["ScenarioFetcher\n(src/fetcher.ts)"]
  DockerClient["Docker CLI Client\n(src/docker/client.ts)"]
  DockerExtract["Tar Stream Extractor\n(src/docker/extract.ts)"]
  Constants["Shared Defaults\n(src/constants.ts)"]
  Shared["@rp-studio/shared\n(schemas, deriveStackProfile,\nbuildImageRef)"]

  Entry --> CLI
  CLI --> InfoCmd
  CLI --> PullCmd

  InfoCmd --> Manifest
  InfoCmd --> Constants
  InfoCmd --> Shared
  Manifest --> Shared

  PullCmd --> Fetcher
  PullCmd --> DockerClient
  PullCmd --> DockerExtract
  PullCmd --> Staging
  PullCmd --> Manifest
  DockerExtract --> TarUnpack["Tar Stream Unpacker\n(src/docker/tar.ts)"]
  DockerClient --> Exec["OS Process Runner\n(src/docker/exec.ts)"]
  DockerClient --> Errors["Docker Error Classifiers\n(src/docker/errors.ts)"]
  DockerExtract --> Exec
  DockerExtract --> Errors

  Fetcher --> Constants
  Fetcher --> Shared
```

### End-to-End `rps pull` Flow

1. **Resolve (`src/fetcher.ts`):** Validate `slug`, `stack`, `version`, and `registry` → build `imageRef`.
2. **Guard Target (`src/staging.ts`):** Validate target folder (`lstat` blocks root, `cwd`/ancestors, symlinks, files, and non-empty dirs without `--force`).
3. **Prepare Image (`src/docker/client.ts`):** Check `docker info`, then stream `docker pull` (or verify local cache via `docker image inspect` when `--no-pull` is passed).
4. **Stage & Extract (`src/staging.ts` + `src/docker/extract.ts` + `src/docker/tar.ts`):** Open hidden sibling temp folder in `path.dirname(targetDir)`, stream `/app` out via locked-down `docker run --entrypoint tar` (skipping `node_modules/`, build dirs, and `*.db*`), and enforce Tar-Slip/allow-list/bomb limits before writing any byte.
5. **Verify & Commit (`src/manifest.ts` + `src/staging.ts`):** Validate `assessment.yaml` inside staging, then atomically rename/backup-swap into place (or clean up staging automatically on any failure).
6. **Report (`src/commands/pull.ts`):** Print scenario title, image ref, file count/size, target directory, and next steps.

---

## 3. Current File Map (Block 4 — In Progress on `feat/cli-pull`)

```text
cli/
├── package.json                  # Public package, bin: { rps, rp-studio }, files: ["dist"]
├── tsconfig.json                 # Strict NodeNext ESM typecheck (noEmit, includes src + tests)
├── tsconfig.build.json           # Build config (rootDir: src -> dist, zero tests in dist/)
├── README.md                     # Concise quick-start entrypoint (auto-rendered on GitHub)
├── SPEC.md                       # Command contracts, Mini-ADRs, and security invariants
├── ARCHITECTURE.md               # This file (structure, patterns, security map & build log)
├── src/                          # 100% production code
│   ├── index.ts                  # Executable entrypoint (#!/usr/bin/env node -> parseAsync)
│   ├── cli.ts                    # createProgram() + runtime package.json version loader
│   ├── constants.ts              # Cross-command defaults (DEFAULT_REGISTRY)
│   ├── utils.ts                  # Shared leaf error helpers (getErrnoCode, toErrorMessage)
│   ├── manifest.ts               # I/O: reads & validates assessment.yaml (Result pattern)
│   ├── fetcher.ts                # ScenarioFetcher interface + M1 RegistryScenarioFetcher
│   ├── staging.ts                # Target dir guard + Execute-Around withSiblingStage() transaction
│   ├── docker/
│   │   ├── exec.ts               # Hardened OS process runner (PATH-only Windows exec, timeouts, 8 KB stderr)
│   │   ├── errors.ts             # Pure Docker arg validation, ANSI-safe stderr summary, failure classifiers
│   │   ├── client.ts             # Thin DockerClient adapter (checkDaemon, imageExists, pullImage)
│   │   ├── tar.ts                # Hardened tar v8 stream unpacker (zero Docker/process coupling)
│   │   └── extract.ts            # Locked-down docker run --entrypoint tar + stream coordinator
│   └── commands/
│       ├── info.ts               # runInfo(), formatScenarioInfo(), registerInfoCommand()
│       └── pull.ts               # runPull(), formatPullSuccess(), registerPullCommand()
└── tests/                        # Mirrors src/ 1-to-1
    ├── cli.test.ts               # CLI integration tests (--version, --help, --json, exitCode)
    ├── fetcher.test.ts           # Unit + security boundary tests for slug/stack/version/registry
    ├── staging.test.ts           # Target dir guards + atomic sibling staging/swap tests
    ├── helpers/
    │   └── tar-builder.ts        # Authentic POSIX ustar tar generator for archive security tests
    ├── commands/
    │   ├── info.test.ts          # Unit + temp-dir integration tests for info
    │   └── pull.test.ts          # End-to-end pull orchestration, --no-pull, --force rollback tests
    └── docker/
        ├── exec.test.ts          # Real child-process tests (ENOENT, 128 KB pipe cap, timeout kill)
        ├── errors.test.ts        # Validation, ANSI stripping, daemon-vs-not-found, Ctrl+C tests
        ├── client.test.ts        # Deterministic adapter tests via injected fake CommandExecutor
        ├── tar.test.ts           # Tar-Slip, absolute path, symlink/hardlink/FIFO, tar-bomb tests
        └── extract.test.ts       # Docker args, stream piping, early abort kill, timeout tests
```

---

## 4. Key Patterns Used (and Why)

| Pattern | Where | Why It Earns Its Keep |
|---|---|---|
| **Composition Root** | `src/index.ts` → `src/cli.ts` | Keeps `createProgram()` pure and testable in Vitest without `process.exit()` killing the test worker. |
| **Command Registration** | `registerInfoCommand(program)` | Keeps `src/cli.ts` ~25 lines even as Blocks 4–7 add `pull`, `diff`, `reset`, `up`, `down`, `repro`, `test`, and `report`. |
| **Result Pattern (Discriminated Unions)** | `LoadManifestResult`, `InfoResult`, `FetchScenarioResult`, `DockerClientResult`, `ImageExistsResult` | Makes invalid states unrepresentable and turns expected failures (missing file, bad YAML, invalid flag, daemon down, timeout, `Ctrl+C`) into typed values instead of uncaught exceptions. |
| **Strategy / Adapter** | `ScenarioFetcher` (`src/fetcher.ts`) | Decouples `rps pull` from M1 registry string formatting so M2's `HttpScenarioFetcher` (NestJS catalog API + `@sha256:` digests) drops in without rewriting `commands/pull.ts`. |
| **Parse, Don't Validate + Compile-Time Exhaustiveness** | `fetcher.ts` (`STACK_PROFILE_MAP: Record<StackProfile, true>`) | Narrows raw CLI strings once at the boundary; fails TypeScript compilation automatically if `@rp-studio/shared` adds a new `StackProfile`. |
| **Making Illegal States Unrepresentable** | `CommandExecOptions.mode` (`"capture-stderr" \| "inherit"`) | Prevents callers from passing unconsumed `stdout: "pipe"` combinations that deadlock the OS pipe buffer on chatty commands like `docker info`. |
| **Injectable I/O Port** | `CommandExecutor` (`src/docker/client.ts`) | Allows deterministic millisecond unit tests for `ENOENT`, timeouts, `SIGINT`, and daemon errors without requiring Docker Desktop running. |
| **Composition over Duplication** | `InfoData` embeds `manifest: AssessmentManifest`; `constants.ts` holds `DEFAULT_REGISTRY` | Eliminates schema drift with `@rp-studio/shared` and keeps module dependencies strictly one-way (`commands/* → core → constants`). |
| **Execute-Around (Loan Pattern)** | `withSiblingStage()` (`src/staging.ts`) | Wraps staging creation, atomic backup-swap commit, and `finally` cleanup in one reusable transaction boundary so callers cannot forget cleanup. |
| **TypeScript Assertion Narrowing** | `assertOk()` (`src/commands/pull.ts`) | Narrows any `{ ok: true } \| { ok: false; message: string }` union with zero `as` casts, keeping `runPull()` flat and readable while preserving the typed `PullResult` boundary. |
| **Pure Core / Imperative Shell** | `runInfo` & `formatScenarioInfo` vs `registerInfoCommand` | Lets unit tests verify business logic and formatting directly without mocking `stdout`/`stderr`. |
| **Single Source of Truth** | `getCliVersion()` via `import.meta.url` | Reads `cli/package.json` at runtime without breaking `tsconfig.json`'s `rootDir: "src"` (`TS6059`). |

---

## 5. Security & Reliability Controls by Module

| Module | Threat / Failure Mode Solved | Concrete Mechanism |
|---|---|---|
| `src/fetcher.ts` | Path traversal, CLI arg injection, OCI ref hijacking, prototype lookup bypass, silent empty `--version ""` | Reuses `slugSchema` & `versionSchema` (`!== undefined`), strict OCI host/port/path regex, `Object.prototype.hasOwnProperty` in `isStackProfile()`. |
| `src/docker/exec.ts` | Command injection, Windows CWD binary hijacking, OS pipe deadlock, memory bloat, hung processes & zombie timers | `spawn(..., { shell: false })`, `resolveExecutable()` (`PATH`-only `.exe`), `stdio: ["ignore", "ignore", "pipe"]`, 8 KB bounded draining `stderr`, `SIGTERM → 2s → SIGKILL` with `.unref()` + `settled` guard, `windowsHide: true`. |
| `src/docker/errors.ts` & `client.ts` | Defense-in-depth arg injection, terminal/log injection, daemon-down misclassified as missing image, `Ctrl+C` false failures | `validateImageRefArg()` with `JSON.stringify()`, ANSI/OSC-stripping `summarizeStderr()`, daemon-connection-first `isImageNotFoundResult()`, cross-platform `SIGINT`/`130`/`0xC000013A` `isPullCancelledResult()`. |
| `src/docker/tar.ts` & `extract.ts` | Arbitrary code execution during extract, silent network pull, Tar-Slip (`../`), symlink/hardlink/FIFO escape, tar bombs, stream/child-exit races | `docker run --rm --pull=never --network=none --read-only --entrypoint tar` (`extract.ts`), `tar` v8 `strict: true` + `preservePaths: false` + `onEntry` allow-list (`File`/`OldFile`/`Directory`) + `5,000` entry & `100 MiB` caps (`tar.ts`), immediate child `SIGTERM→SIGKILL` on abort. |
| `src/staging.ts` & `commands/pull.ts` | Destructive overwrites, symlink/root/`cwd` clobbering, half-extracted broken folders, Windows `EXDEV` cross-drive rename errors | `lstat` target checks (blocks symlinks, files, root, `cwd`/ancestors), fail-closed non-empty check (`--force` required), hidden sibling staging in `path.dirname(targetDir)`, post-extract `loadManifest()` before backup-swap commit with rollback on failure. |

---

## 6. Step-by-Step Build Progress

- [x] **Block 3 — `rps info [dir] [--json] [--registry <url>]`**
  - [x] Step 1: Package scaffold (`package.json`, `tsconfig*.json`, `SPEC.md`), `createProgram()` with dynamic version + typo suggestions, executable `src/index.ts`, and `src/cli.test.ts`.
  - [x] Step 2: `src/manifest.ts` (Result-pattern loader + `ENOENT` narrowing + bulleted schema formatter) and `src/commands/info.ts` (`runInfo`, `formatScenarioInfo`, `registerInfoCommand`).
  - [x] Step 3: Temp-dir Vitest suite (`src/commands/info.test.ts` + `src/cli.test.ts`), live verification on `scenarios/clinic-appointment-hardening`, `cli/README.md`, and `cli/ARCHITECTURE.md`.
- [ ] **Block 4 — `rps pull`, `rps diff`, `rps reset`** *(in progress on `feat/cli-pull`)*
  - [x] Step 1: `src/constants.ts`, `src/fetcher.ts`, `src/fetcher.test.ts` (10 tests passing).
  - [x] Step 2A: `src/docker/exec.ts`, `src/docker/errors.ts`, `src/docker/client.ts` + paired tests (`exec.test.ts` 6, `errors.test.ts` 12, `client.test.ts` 12 — 52 total CLI tests passing).
  - [x] Step 2B: `src/docker/tar.ts` + `src/docker/extract.ts` + dedicated `cli/tests/` layout (`tar.test.ts` 6, `extract.test.ts` 7 — 65 total CLI tests passing).
  - [x] Step 3: `src/utils.ts`, `src/staging.ts`, `src/commands/pull.ts`, `tests/staging.test.ts` (7), `tests/commands/pull.test.ts` (6), wired into `src/cli.ts` + CLI deduplication refactor — 79 total CLI tests passing.
  - [ ] Step 4: `src/snapshot.ts` + `src/snapshot.test.ts` wired into `rps pull`.
  - [ ] Step 5: `src/commands/diff.ts` + `src/commands/reset.ts` + final docs & PR into `cli`.
- [ ] **Block 5 — `rps up`, `rps down`, `rps repro`**
- [ ] **Block 6 — `rps test`**
- [ ] **Block 7 — `rps report`, `rps hint`, `rps debrief`**
