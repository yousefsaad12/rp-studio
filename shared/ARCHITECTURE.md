# `@rp-studio/shared` — Architecture & Build Log

> Living architecture doc for the pure shared contract package (`@rp-studio/shared`).
>
> For field contracts, stack compatibility rules, and defaults, see [SPEC.md](./SPEC.md).

---

## 1. What This Package Does

`@rp-studio/shared` is the **single source of truth** for `assessment.yaml` validation, multi-stack compatibility (`express`, `nestjs`, `node-http`, `dotnet`, `go`), and Docker image reference naming (`<registry>/<slug>:<profile>-<version>`). It performs **zero filesystem, process, or network I/O**, so CLI, packager, API, and browser code can all import it safely.

---

## 2. High-Level Architecture (Pure Domain Core)

```mermaid
flowchart LR
  Core["src/schemas/core.ts\n(Slug, Semver, Difficulty,\nHealthcheck, Commands)"]
  Stack["src/schemas/stack.ts\n(StackProfile, StackConfig,\nCross-Field Matrix, deriveStackProfile)"]
  Assessment["src/schemas/assessment.ts\n(AssessmentManifest, buildImageRef,\nsafeParseAssessmentYaml)"]
  Barrel["src/index.ts\n(Public Barrel Exports)"]
  Consumers["Consumers\n(@rp-studio/packager, @rp-studio/cli,\nfuture API & Web)"]

  Core --> Assessment
  Stack --> Assessment
  Core --> Barrel
  Stack --> Barrel
  Assessment --> Barrel
  Barrel --> Consumers
```

---

## 3. File Map

```text
shared/
├── package.json                  # Workspace package (@rp-studio/shared), ESM exports -> dist/
├── tsconfig.json                 # Strict NodeNext ESM TypeScript config
├── README.md                     # Quick-start entrypoint (auto-rendered on GitHub)
├── SPEC.md                       # Field contract, stack matrix, defaults, and image rules
├── ARCHITECTURE.md               # This file (structure + living build log)
├── src/
│   ├── index.ts                  # Facade / barrel export of all schemas, types, and helpers
│   └── schemas/
│       ├── core.ts               # Primitive & sub-object Zod schemas (slug, semver, healthcheck, commands)
│       ├── stack.ts              # Stack compatibility matrix, default testRunner inference, deriveStackProfile()
│       └── assessment.ts         # Root manifest schema, image ref consistency check, buildImageRef(), YAML parsers
└── test/
    ├── core-schemas.test.ts      # Primitive, default, and strict-key tests (12 tests)
    ├── stack-schema.test.ts      # Stack matrix & invalid cross-field combo tests (5 tests)
    ├── assessment.test.ts        # Full manifest, buildImageRef, and YAML parser tests (6 tests)
    ├── fixtures.test.ts          # End-to-end YAML fixture validation tests (9 tests)
    └── fixtures/                 # 5 valid stack YAML fixtures + 4 invalid negative fixtures
```

---

## 4. Key Patterns Used (and Why)

| Pattern | Where | Why It Earns Its Keep |
|---|---|---|
| **Parse, Don't Validate** | `src/schemas/*.ts` | Zod parses untrusted YAML/JSON once at the boundary, applying defaults (`timeboxMinutes`, `frontend`, `testRunner`) and returning a strongly typed `AssessmentManifest`. |
| **Fail-Closed Validation (`.strict()`)** | Root manifest, `stack`, `healthcheck`, `commands` | Rejects typos (e.g. `xp_reward` instead of `xpReward`) immediately instead of silently dropping unknown keys. |
| **Result Pattern** | `safeParseAssessmentYaml()` | Returns `{ ok: true, data } \| { ok: false, issues }` with field-level paths so CLIs can print clean user-facing errors without catching raw exceptions. |
| **Single Source of Truth** | `deriveStackProfile()` & `buildImageRef()` | Guarantees `@rp-studio/packager` and `@rp-studio/cli` always compute identical stack profiles and Docker image tags. |
| **Facade / Barrel Exports** | `src/index.ts` | Exposes a clean public surface (`@rp-studio/shared`) so consumers never depend on internal file paths. |

---

## 5. Build Status (Block 1 — Complete)

- [x] **Core Schemas (`src/schemas/core.ts`):** Slug, semver, difficulty, healthcheck, commands, and strict unknown-key rejection.
- [x] **Stack Matrix (`src/schemas/stack.ts`):** Cross-field validation across all 5 `StackProfile`s + default `testRunner` inference + `deriveStackProfile()`.
- [x] **Manifest & YAML Parsers (`src/schemas/assessment.ts`):** `buildImageRef()`, optional `image` consistency check, and `safeParseAssessmentYaml()`.
- [x] **Verification:** `32/32` Vitest tests passing (including 9 real YAML fixtures covering all 5 stacks and 4 negative error cases).
