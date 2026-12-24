# `@rp-studio/packager` — Architecture & Build Log

> Living architecture doc for the private maintainer CLI (`rp-studio-pack`). Updated after each build step.
>
> For locked-in Mini-ADRs and requirements, see [SPEC.md](./SPEC.md).

---

## 1. What This Package Does

`@rp-studio/packager` (`rp-studio-pack`) takes a calibrated scenario directory containing `assessment.yaml`, validates it against `@rp-studio/shared`, generates deterministic Linux Docker files (`Dockerfile`, `.dockerignore`, `docker-compose.yml`) for that scenario's stack, writes them safely to disk, and builds the runnable OCI image.

---

## 2. High-Level Architecture (Functional Core, Imperative Shell)

We strictly separate **pure template generation** (zero filesystem or Docker I/O, fast unit tests) from **thin I/O adapters** (reading/writing files and spawning `docker`).

```mermaid
flowchart LR
  CLI["CLI Entrypoint\n(src/index.ts -> src/cli.ts)"]
  Shared["@rp-studio/shared\n(safeParseAssessmentYaml,\nderiveStackProfile, buildImageRef)"]
  Loader["Step 3: Manifest Loader\n& Safe File Stamper (I/O)"]
  Core["Step 2: Pure Template Registry\n(src/templates/ - Zero I/O)"]
  Docker["Step 4: Docker Runner\n(spawn docker build - I/O)"]

  CLI --> Loader
  Loader --> Shared
  Loader --> Core
  Core --> Shared
  CLI --> Docker
```

---

## 3. Current File Map (What We Built So Far)

```text
packager/
├── package.json                  # Private workspace package, bin: rp-studio-pack
├── tsconfig.json                 # Strict NodeNext ESM (includes tests for IDE/tsc)
├── tsconfig.build.json           # Build config (excludes *.test.ts from dist/)
├── SPEC.md                       # Requirements, stack matrix, and Mini-ADRs
├── ARCHITECTURE.md               # This file (structure + living build log)
└── src/
    ├── index.ts                  # Thin Composition Root (#!/usr/bin/env node)
    ├── cli.ts                    # Commander program factory: createProgram()
    ├── cli.test.ts               # CLI smoke tests (flags, --help, @rp-studio/shared)
    ├── manifest.ts               # I/O: reads assessment.yaml, validates via @rp-studio/shared (Result pattern)
    ├── stamper.ts                # I/O: fail-closed file stamper (pre-check + dryRun + force/"wx" write)
    └── templates/                # PURE CORE (zero fs / zero Docker)
        ├── types.ts              # GeneratedTemplates, ProfileTemplateStrategy, TemplateRegistry
        ├── dockerignore.ts       # BASE_DOCKERIGNORE_ENTRIES + buildDockerignore(extras)
        ├── dockerfiles.ts        # buildNodeDockerfile, buildDotnetDockerfile, buildGoDockerfile
        ├── compose.ts            # buildDockerCompose() via yaml stringify + formatComposeDuration()
        ├── index.ts              # TEMPLATE_REGISTRY (Record<StackProfile, ...>) + generateTemplates()
        └── index.test.ts         # Unit tests across all 5 StackProfiles + LF/YAML checks
```

---

## 4. Key Patterns Used (and Why)

| Pattern | Where | Why It Earns Its Keep |
|---|---|---|
| **Composition Root** | `src/index.ts` → `src/cli.ts` | Keeps `createProgram()` pure and testable in Vitest without `process.exit()` killing the test runner. |
| **Functional Core, Imperative Shell** | `src/templates/` vs. Steps 3–4 | Lets us test all 5 stacks in <1s without Docker installed; makes `--dry-run` trivial. |
| **Strategy Pattern (Typed Registry)** | `TEMPLATE_REGISTRY: Record<StackProfile, ProfileTemplateStrategy>` | Eliminates `if/else` spaghetti and gives **compile-time exhaustiveness** if a new `StackProfile` is added to `@rp-studio/shared`. |
| **Composition over Inheritance** | `NODE_STRATEGY`, `NODE_RUNTIME_LINES`, `BASE_DOCKERIGNORE_ENTRIES` | `express`, `node-http`, and `nestjs` share one strategy; `.NET` and `Go` reuse the Node 22 copy lines and shared `.dockerignore` base. |
| **Single Source of Truth** | `deriveStackProfile()` & `buildImageRef()` from `@rp-studio/shared` | Guarantees `rp-studio-pack` and `rp-studio` always agree on stack profiles and image tags. |
| **Result Pattern + Parse, Don't Validate** | `src/manifest.ts` (`LoadManifestResult`) | Turns missing/invalid `assessment.yaml` into typed `{ ok: false, kind, issues }` values instead of uncaught stack traces. |
| **Fail-Closed Pre-Check + Atomic `wx`** | `src/stamper.ts` (`stampTemplates`) | Pre-checks all 3 files before writing any so conflicts never leave half-written folders; uses `"wx"` flag for OS-level overwrite safety unless `--force` is passed. |

---

## 5. Step-by-Step Build Progress

- [x] **Step 1 — Package Scaffold & Workspace Wiring**
  - Wired `packager` into `pnpm-workspace.yaml` with `@rp-studio/shared` (`workspace:*`) and `commander`.
  - Built `createProgram()` + `pack [dir]` flags (`--registry`, `--dry-run`, `--force`, `--no-build`) + 4 CLI smoke tests.
- [x] **Step 2 — Pure Template Registry (`src/templates/`)**
  - Defined strict strategy contracts (`types.ts`).
  - Built pure `.dockerignore`, `Dockerfile` (all 5 stacks), and `docker-compose.yml` (`yaml` `stringify`) generators.
  - Wired `TEMPLATE_REGISTRY` + `generateTemplates()` + 8 Vitest tests covering all 5 profiles (`12/12` total passing).
- [ ] **Step 3 — Manifest Loader & Safe File Stamper (I/O Boundary)**
  - Read `[dir]/assessment.yaml`, validate with `safeParseAssessmentYaml()`, support `--dry-run`, and fail closed on existing files unless `--force` is passed.
- [ ] **Step 4 — Docker Build Runner (`spawn`, Preflight Check & `--no-build`)**
  - Verify Docker daemon (`docker info`), stream `docker build -t <imageRef> <dir>` with `shell: false`, and respect `--no-build`.
- [ ] **Step 5 — End-to-End Docker Verification**
  - Run `rp-studio-pack pack` against a real Node/Express/Prisma/SQLite/React-Vite scenario, start with `docker compose up`, verify `/api/health` (`200`), `:5173` UI, and live hot-reload.
