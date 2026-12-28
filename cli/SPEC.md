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
