# `@rp-studio/packager` — Block 2 Specification (`rp-studio-pack pack`)

> **Scope:** Private maintainer CLI (`@rp-studio/packager`, binary `rp-studio-pack`) for scenario packaging and Docker image building inside the `packager/` workspace package.
>
> **Audience Boundary:** Kept intentionally separate from the candidate-facing `@rp-studio/cli` (`cli/`, binary `rp-studio`). `@rp-studio/packager` is `"private": true` and never published to candidates, keeping candidate `--help` clean and isolating maintainer/publishing workflows.
>
> **Architecture Boundary:** Keep template generation **pure** (no filesystem or Docker I/O) so it can be unit-tested fast without Docker. Isolate manifest loading, file writing, and `docker` process execution in thin I/O adapters.

---

## 1. Locked-In Architecture Decisions (Mini-ADRs)

| Decision | Chosen Approach | Tradeoff Accepted |
|---|---|---|
| **Maintainer vs. Candidate Split** | Separate private `@rp-studio/packager` (`packager/`, bin `rp-studio-pack`) from public `@rp-studio/cli` (`cli/`, bin `rp-studio`) | One extra workspace package to wire (`package.json` + `tsconfig.json`), in exchange for a clean security & UX boundary. |
| **Image Ref Naming** | Single source of truth via `buildImageRef(manifest, registry)` from `@rp-studio/shared` → `<registry>/<slug>:<profile>-<version>` | Always requires a valid `assessment.yaml` before building. |
| **Multi-Stack Templates** | Per-profile template registry (**Strategy pattern**) keyed by `StackProfile` (`express`, `nestjs`, `node-http`, `dotnet`, `go`) | Small template files per profile instead of one mega-Dockerfile. |
| **Live Local Editing** | Host bind mount (`.:/app`) + anonymous dependency volume (`/app/node_modules`, etc.) + polling watch env vars + `init: true` | Candidates cannot install arbitrary new packages on the host without recreating the container (fits 60-min assessments). |
| **Container Topology (M1)** | Single dev container (`app`) running backend (`:3001`) + React/Vite (`:5173`) with `init: true` (tini signal handling) | Combined container logs; revisit if Go/.NET frontend isolation is needed later. |
| **External Access (No Nginx in M1)** | Direct Docker port mapping (`3001:3001`, `5173:5173`) + `0.0.0.0` binding instead of an Nginx reverse proxy | Two `localhost` ports (`:5173` UI, `:3001` API) instead of a single `:80` URL, in exchange for zero extra process supervision and out-of-the-box Vite HMR WebSockets. Revisit for production hosting or reverse-proxy scenarios. |
| **Base Image Family (`glibc` vs. `musl`)** | Debian `bookworm` (`node:22-bookworm-slim`, `golang:1.23-bookworm`, `dotnet/sdk:8.0`) instead of `alpine` | ~60–100 MB larger base image, in exchange for prebuilt native binaries (`better-sqlite3`, Prisma engines) working reliably without `musl` / C++ build failures. |
| **Artifact Model (M1)** | Docker image is the single artifact — `.dockerignore` ensures clean starter files are baked into `/app` so Block 4 (`pull`) can extract them via `docker create` + `docker cp` | Defers separate `starter.tar.gz` CDN bundles until Milestone 2. |
| **Execution Runtime (M1 vs. Codespaces)** | Local Docker Desktop + OCI image first; keep BYO-Cloud (`devcontainer.json` + GitHub Codespaces) as a future zero-install add-on | Candidates need Docker locally in M1, in exchange for avoiding GitHub account/quota limits, billing surprises, and keeping full control over local workflow. |
| **Node 22 in `.NET` & `Go` Images** | `COPY --from=node:22-bookworm-slim` (copy `node` binary + `node_modules`, symlink `npm`/`npx`) instead of `curl \| bash` | 4 extra Dockerfile lines in exchange for deterministic builds with zero external script supply-chain risk and no collision with `/usr/local/go`. |
| **`docker-compose.yml` Serialization** | Structured JS object serialized via `yaml` (`stringify` with `lineWidth: 0`, `LF` normalized) instead of hand-concatenated YAML lines | One lightweight runtime dependency (`yaml`), in exchange for guaranteed valid YAML escaping and indentation. |
| **Fail-Closed File Stamping** | Pre-check all 3 target files via `access()` before writing any + OS-level `flag: force ? "w" : "wx"` in `src/stamper.ts` | Two short loops instead of one, in exchange for all-or-nothing conflict handling (zero half-written folders) and TOCTOU race protection. |
| **Orchestrator & Result Pattern** | Dedicated `src/pack.ts` (`runPack`) returning a typed `RunPackResult` (`stage: "manifest" \| "stamp" \| "docker"`) instead of throwing raw `Error`s inside `cli.ts`; tested with real `fs.mkdtemp` temp dirs | One extra nesting level (`result.failure`) and ~50-line file, in exchange for exhaustive error handling, zero `fs` mocks, and clean stage separation. |
| **Docker Process Execution** | `child_process.spawn("docker", args, { shell: false })` wrapped in `createDockerRunner(exec)` (`docker info` with `stdio: "ignore"`, `docker build` with `stdio: "inherit"`) | No shell shortcuts or raw command strings, in exchange for zero command-injection risk, live BuildKit streaming, and fast unit tests via injected `CommandExecutor`. |
| **Image Size & Candidate Layer Caching (M1)** | Keep official base images (`node:22-bookworm-slim`, etc.) with `rm -rf /root/.npm` in the same `RUN` layer (~195 MB compressed first pull); defer any custom shared `base-node` image until multi-scenario duplication is measured | Layer reuse happens **locally on each candidate's machine** (not across different candidates/machines): shared base layers (~80 MB) are reused across same-stack scenarios on the same machine, while scenario-specific layers (~115 MB) are downloaded per scenario. |

---

## 2. CLI Contract (`rp-studio-pack pack`)

```text
rp-studio-pack pack [dir] [options]
```

| Argument / Flag | Default | Description |
|---|---|---|
| `[dir]` | `.` | Path to a calibrated scenario directory containing `assessment.yaml` |
| `--registry <url>` | `ghcr.io/rp-studio` | Target container registry prefix passed to `buildImageRef()` |
| `--dry-run` | `false` | Validate manifest and print what would be stamped + the computed image ref without writing files or running Docker |
| `--force` | `false` | Overwrite existing `Dockerfile`, `.dockerignore`, or `docker-compose.yml` (fail-closed if omitted and any target file already exists) |
| `--no-build` | `false` | Stamp the Docker files only and skip `docker build` |
| `--push` | `false` | Push the built Docker image to the target registry via `docker push` |

### Exit Codes
- `0` — Manifest valid, files stamped (or dry-run printed), and `docker build` succeeded (unless `--no-build` or `--dry-run`).
- Non-zero (`1`) — Missing/invalid `assessment.yaml`, existing Docker files without `--force`, Docker daemon unreachable, or `docker build` failed.

---

## 3. Stamped Files & Per-Profile Matrix

`rp-studio-pack pack` generates three deterministic files inside `[dir]`:
1. **`Dockerfile`** — Installs Linux runtime + dependencies and prepares `/app` with clean starter files.
2. **`.dockerignore`** — Prevents host artifacts from leaking into the image or breaking Linux builds. Must exclude at minimum: `.git`, `node_modules`, `dist`, `*.db`, `*.db-journal`, `*.db-wal`, `.env`, `.DS_Store`.
3. **`docker-compose.yml`** — Configured for live local editing:
   - `image`: exact value from `buildImageRef(manifest, registry)`
   - `init: true` (proper `SIGTERM` forwarding and zombie reaping)
   - Bind mount `.:/app` + profile-specific anonymous dependency volume(s)
   - Exposed ports: backend (`3001:3001`) and React/Vite UI (`5173:5173`)
   - Polling watch environment variables enabled for Windows/macOS bind mounts
   - Healthcheck aligned with `manifest.healthcheck` (`url`, `intervalMs`, `timeoutMs`)

### Stack Profile Matrix

| Profile | Base Image Family | Anonymous Dep Volume(s) | Polling / Watch Env Vars | Notes |
|---|---|---|---|---|
| `express` | `node:22-bookworm-slim` (glibc) | `/app/node_modules` | `CHOKIDAR_USEPOLLING=true`, `WATCHPACK_POLLING=true` | Avoid `alpine` (`musl` breaks `better-sqlite3` & Prisma native engines) |
| `node-http` | `node:22-bookworm-slim` (glibc) | `/app/node_modules` | `CHOKIDAR_USEPOLLING=true`, `WATCHPACK_POLLING=true` | Shares Node base template with `express` |
| `nestjs` | `node:22-bookworm-slim` (glibc) | `/app/node_modules` | `CHOKIDAR_USEPOLLING=true`, `WATCHPACK_POLLING=true` | Runs Nest watch + Vite (`0.0.0.0`) |
| `dotnet` | `mcr.microsoft.com/dotnet/sdk:8.0` (+ Node for Vite) | `/app/server/obj`, `/app/server/bin`, `/app/node_modules` | `DOTNET_USE_POLLING_FILE_WATCHER=true`, `CHOKIDAR_USEPOLLING=true` | Template registered in Step 2; live E2E verified when first `.NET` scenario is added |
| `go` | `golang:1.23-bookworm` (+ Node for Vite) | `/go/pkg/mod`, `/app/node_modules` | `CHOKIDAR_USEPOLLING=true` | Template registered in Step 2; live E2E verified when first `Go` scenario is added |

> **Critical Networking Rule:** Inside Docker, binding to `127.0.0.1` makes services unreachable from the host browser. Both backend (`0.0.0.0:3001`) and Vite (`vite --host 0.0.0.0 --port 5173`) must bind to `0.0.0.0`.

---

## 4. Failure Modes & Pitfalls to Guard Against

1. **Stale `shared/dist/`:** `@rp-studio/packager` imports `@rp-studio/shared` via `dist/`. Always build workspace dependencies in order (`pnpm -r build`).
2. **Untestable CLI Entrypoint:** Calling `program.parse()` at module top-level breaks Vitest imports. Separate `createProgram()` (testable) from `index.ts` (thin entrypoint with `#!/usr/bin/env node`).
3. **Command Injection in Docker Calls:** Never pass user-supplied paths or `--registry` strings into `exec("docker build ...")` with shell interpolation. Use `child_process.spawn("docker", [...args])` with an explicit argument array (`shell: false`).
4. **Windows `CRLF` & `inotify` Drops:** Keep generated files `LF`-normalized (`\n`) and enable polling env vars so Docker Desktop (WSL2) reliably detects local saves. Note that Node's built-in `node --watch` uses Linux `inotify` and ignores `CHOKIDAR_USEPOLLING=true`, so scenario `scripts/dev.mjs` needs a polling watcher fallback when `CHOKIDAR_USEPOLLING=true`.
5. **Accidental Overwrite:** Never silently clobber a hand-edited `Dockerfile` or `docker-compose.yml` — fail closed unless `--force` is passed.
6. **Prisma `postinstall` During `docker build`:** Scenarios with `"postinstall": "prisma generate"` fail during `npm ci` if `prisma/schema.prisma`, `prisma.config.*`, or `ENV DATABASE_URL` are missing. Copy `prisma/` + `prisma.config*` and set `ENV DATABASE_URL="file:./data/dev.db"` *before* `RUN npm ci`.

---

## 5. Step-by-Step Build Plan *(Completed — see [ARCHITECTURE.md](./ARCHITECTURE.md))*

### Step 1 — `@rp-studio/packager` Package Scaffold & Workspace Wiring
- **Goal:** Add `packager` to `pnpm-workspace.yaml`, create `packager/` with `@rp-studio/shared` (`workspace:*`) and `commander`, configure strict ESM TypeScript (`NodeNext`), separate `createProgram()` from `index.ts`, and register the `pack` subcommand + flags.
- **Verify:**
  - `pnpm -r build` succeeds (`shared` then `packager`)
  - `pnpm --filter @rp-studio/packager test` passes smoke test(s)
  - `node packager/dist/index.js pack --help` exits `0` and displays `[dir]`, `--registry`, `--dry-run`, `--force`, `--no-build`

### Step 2 — Pure Template Registry (`Dockerfile`, `.dockerignore`, `docker-compose.yml`)
- **Goal:** Implement pure template generators keyed by `StackProfile` (zero I/O) returning `{ dockerfile, dockerignore, dockerCompose, imageRef }` for any valid `AssessmentManifest` + `registry`.
- **Verify:** Unit tests cover all 5 profiles and assert `buildImageRef()` output, `init: true`, bind mount + anonymous volumes, polling env vars, `0.0.0.0` binding, and `.dockerignore` exclusions.

### Step 3 — Manifest Loader & Safe File Stamper (I/O Boundary)
- **Goal:** Read `[dir]/assessment.yaml`, validate with `safeParseAssessmentYaml()` from `@rp-studio/shared` (printing field-level errors on failure), implement `--dry-run`, and write the 3 files with fail-closed overwrite protection (`--force` to overwrite).
- **Verify:** Unit/integration tests using temporary directories cover valid manifest, invalid manifest, missing manifest, `--dry-run` (writes nothing), and existing-file refusal vs. `--force`.

### Step 4 — Docker Build Runner (`spawn`, Preflight Check & `--no-build`)
- **Goal:** Add a thin Docker runner adapter using `spawn("docker", ...)` that checks daemon availability (`docker info`), streams `docker build -t <imageRef> <dir>` logs live, propagates exit codes cleanly, and respects `--no-build`.
- **Verify:** Unit tests with an injected/mocked runner verify exact argument arrays (no shell injection), error propagation, and `--no-build` skipping Docker.

### Step 5 — End-to-End Docker Verification (Live Run + Hot-Reload)
- **Goal:** Run `rp-studio-pack pack` against a real/minimal Node Express + Prisma + SQLite + React/Vite scenario, start it with `docker compose up`, verify `GET /api/health` returns `200`, confirm the React UI loads on `http://localhost:5173`, and confirm editing a local file hot-reloads inside the container without rebuilding.
- **Verify:** All Block 2 Done Criteria in `ROADMAP.md` pass cleanly.
