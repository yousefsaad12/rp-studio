# `@rp-studio/cli` — Architecture & Build Log

> Living architecture doc for the candidate-facing CLI (`rps` / `rp-studio`). Updated after each block.
>
> For locked-in Mini-ADRs and command contracts, see [SPEC.md](./SPEC.md).

---

## 1. What This Package Does

`@rp-studio/cli` (`rps` / `rp-studio`) is the public CLI candidates install and run locally to inspect (`info`), pull (`pull`), run (`up`/`down`/`repro`), and grade (`test`/`report`) RP Studio backend engineering scenarios.

---

## 2. High-Level Architecture (Pure Core, Imperative Shell)

Each command lives in its own module under `src/commands/` and separates **core data logic** (`runInfo`) + **pure formatting** (`formatScenarioInfo`) from the **thin Commander terminal adapter** (`registerInfoCommand`).

```mermaid
flowchart LR
  Entry["Composition Root\n(src/index.ts)"]
  CLI["Program Factory\n(src/cli.ts: createProgram)"]
  Adapter["Command Adapter\n(src/commands/info.ts:\nregisterInfoCommand)"]
  Core["Command Logic & Formatter\n(runInfo, formatScenarioInfo)"]
  Manifest["Manifest Loader (I/O)\n(src/manifest.ts)"]
  Shared["@rp-studio/shared\n(safeParseAssessmentYaml,\nderiveStackProfile, buildImageRef)"]

  Entry --> CLI
  CLI --> Adapter
  Adapter --> Core
  Core --> Manifest
  Core --> Shared
  Manifest --> Shared
```

---

## 3. Current File Map (Block 3)

```text
cli/
├── package.json                  # Public package, bin: { rps, rp-studio }, files: ["dist"]
├── tsconfig.json                 # Strict NodeNext ESM (includes tests for IDE/tsc)
├── tsconfig.build.json           # Build config (excludes *.test.ts from dist/)
├── README.md                     # Quick-start entrypoint (auto-rendered on GitHub)
├── SPEC.md                       # Command contracts, roadmap, and Mini-ADRs
├── ARCHITECTURE.md               # This file (structure + living build log)
└── src/
    ├── index.ts                  # Executable entrypoint (#!/usr/bin/env node -> parseAsync)
    ├── cli.ts                    # createProgram() + runtime package.json version loader
    ├── cli.test.ts               # CLI integration tests (--version, --help, --json, exitCode)
    ├── manifest.ts               # I/O: reads & validates assessment.yaml (Result pattern)
    └── commands/
        ├── info.ts               # runInfo(), formatScenarioInfo(), registerInfoCommand()
        └── info.test.ts          # Unit + temp-dir integration tests for info
```

---

## 4. Key Patterns Used (and Why)

| Pattern | Where | Why It Earns Its Keep |
|---|---|---|
| **Composition Root** | `src/index.ts` → `src/cli.ts` | Keeps `createProgram()` pure and testable in Vitest without `process.exit()` killing the test worker. |
| **Command Registration** | `registerInfoCommand(program)` | Keeps `src/cli.ts` ~25 lines even as Blocks 4–7 add `pull`, `up`, `down`, `repro`, `test`, `report`, and `submit`. |
| **Result Pattern (2-Level Discriminated Union)** | `LoadManifestResult`, `InfoResult` (`ok` → `stage`) | Makes invalid states unrepresentable and turns expected user errors (missing file, bad YAML, blank `--registry`) into typed values instead of uncaught exceptions. |
| **Composition over Duplication** | `InfoData` embeds `manifest: AssessmentManifest` | Avoids schema drift with `@rp-studio/shared` while keeping CLI-derived fields (`dir`, `profile`, `imageRef`) cleanly separated. |
| **Pure Core / Imperative Shell** | `runInfo` & `formatScenarioInfo` vs `registerInfoCommand` | Lets unit tests validate business logic and output formatting directly without mocking `stdout`/`stderr`. |
| **Single Source of Truth** | `getCliVersion()` via `import.meta.url` | Reads `cli/package.json` at runtime without breaking `tsconfig.json`'s `rootDir: "src"` (`TS6059`). |

---

## 5. Step-by-Step Build Progress

- [x] **Block 3 — `rps info [dir] [--json] [--registry <url>]`**
  - [x] Step 1: Package scaffold (`package.json`, `tsconfig*.json`, `SPEC.md`), `createProgram()` with dynamic version + typo suggestions, executable `src/index.ts`, and `src/cli.test.ts`.
  - [x] Step 2: `src/manifest.ts` (Result-pattern loader + `ENOENT` narrowing + bulleted schema formatter) and `src/commands/info.ts` (`runInfo`, `formatScenarioInfo`, `registerInfoCommand`).
  - [x] Step 3: Temp-dir Vitest suite (`src/commands/info.test.ts` + `src/cli.test.ts`), live verification on `scenarios/clinic-appointment-hardening`, `cli/README.md`, and `cli/ARCHITECTURE.md`.
- [ ] **Block 4 — `rps pull`, `rps diff`, `rps reset`**
- [ ] **Block 5 — `rps up`, `rps down`, `rps repro`**
- [ ] **Block 6 — `rps test`**
- [ ] **Block 7 — `rps report`, `rps hint`, `rps debrief`**
