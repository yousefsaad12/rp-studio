# `@rp-studio/shared` — Block 1 Specification

> **Scope:** Assessment manifest contract, multi-stack compatibility validation, and variant/image helpers for RP Studio.
> **Boundary:** Pure validation & TypeScript types only (zero filesystem or network I/O) so `cli/`, `api/`, and `web/` (browser) can all import `@rp-studio/shared` safely.

---

## 1. `assessment.yaml` Field Contract

| Field | Required? | Type / Validation Rule |
|---|---|---|
| `slug` | Required | Kebab-case string (`^[a-z0-9]+(?:-[a-z0-9]+)*$`) |
| `title` | Required | Non-empty string |
| `version` | Required | Semver string (`MAJOR.MINOR.PATCH`, e.g. `"1.0.0"`) |
| `difficulty` | Required | `"entry" \| "junior" \| "mid" \| "senior"` |
| `timeboxMinutes` | Optional | Positive integer (default: `60`) |
| `xpReward` | Required | Positive integer |
| `stack.runtime` | Required | `"node" \| "dotnet" \| "go"` |
| `stack.framework` | Required | Allowed for `(runtime, framework)` (see Section 2) |
| `stack.orm` | Required | Allowed for `(runtime, framework)` (see Section 2) |
| `stack.database` | Required | `"sqlite"` *(extensible to `"postgres"` in Milestone 3)* |
| `stack.frontend` | Optional | `"react-vite"` (default: `"react-vite"`) |
| `stack.testRunner` | Optional | Allowed for `(runtime, framework)`; inferred if omitted (see Section 2) |
| `image` | Optional | Docker image ref; if present, must match `slug`, `<profile>`, and `version` (see Section 3) |
| `healthcheck.url` | Required | Valid HTTP/HTTPS URL string (e.g. `"http://localhost:3001/api/health"`) |
| `healthcheck.intervalMs` | Optional | Positive integer (default: `1000`) |
| `healthcheck.timeoutMs` | Optional | Positive integer (default: `30000`) — maximum total time to wait for the health URL to return `200` |
| `commands.dev` | Required | Non-empty string |
| `commands.repro` | Required | Non-empty string |
| `commands.testBaseline` | Required | Non-empty string |
| `commands.setup` | Optional | Non-empty string |
| `commands.testTask` | Optional | Non-empty string |

---

## 2. Stack Compatibility Matrix

Aligned with `.agents/skills/assessment-scaffolder/scripts/stack-profiles.ts` (`PRIMARY_BACKENDS`) and `.agents/skills/assessment-architect/references/blueprint-schema.md`. Invalid cross-field combinations (e.g., `runtime: "dotnet"` with `testRunner: "jest"`, or `runtime: "go"` with `orm: "prisma"`) **must fail validation** with a field-level error.

| Profile | `runtime` | Allowed `framework` | Allowed `orm` | Allowed `testRunner` *(default in bold)* | `database` |
|---|---|---|---|---|---|
| `express` | `node` | `express` | `prisma` | **`node:test`**, `vitest`, `jest` | `sqlite` |
| `nestjs` | `node` | `nestjs` | `prisma` | **`jest`**, `vitest` | `sqlite` |
| `node-http` | `node` | `node-http` | `prisma` | **`node:test`**, `vitest`, `jest` | `sqlite` |
| `dotnet` | `dotnet` | `dotnet` | `ef-core`, `dapper` | **`dotnet-test`** | `sqlite` |
| `go` | `go` | `net-http`, `chi`, `gin` | `sqlc`, `gorm`, `database-sql` | **`go-test`** | `sqlite` |

---

## 3. Variants & Image Naming

- **Variant identity:** Each scenario has one shared `slug` and `title`, and one self-contained `assessment.yaml` per stack variant. A variant is uniquely identified by `(slug, profile)`.
- **`<profile>` derivation:** Derived unambiguously from `(stack.runtime, stack.framework)`:
  - `node` + `express` → `"express"`
  - `node` + `nestjs` → `"nestjs"`
  - `node` + `node-http` → `"node-http"`
  - `dotnet` + `dotnet` → `"dotnet"`
  - `go` + (`net-http` | `chi` | `gin`) → `"go"` *(one Go variant per scenario in M1–M2)*
- **Image convention:** `<registry>/<slug>:<profile>-<version>`
  - Example: `ghcr.io/rp-studio/ecommerce-sqlite-hardening:express-1.0.0`
  - Example: `ghcr.io/rp-studio/ecommerce-sqlite-hardening:go-1.0.0`
- **Single source of truth for `image`:**
  - `image` is **optional** in `assessment.yaml`.
  - `@rp-studio/shared` exports a helper `buildImageRef(manifest, registry)` to compute `<registry>/<slug>:<profile>-<version>`.
  - If `image` **is** explicitly provided in `assessment.yaml`, validation must enforce that:
    1. The repository name equals `<slug>` or ends with `/<slug>`.
    2. The tag equals `<profile>-<version>`.

---

## 4. Defaults & Unknown Keys

- **Unknown keys — Reject (`strict` mode):**
  - Root manifest, `stack`, `healthcheck`, and `commands` objects must all reject unrecognized keys.
  - Purpose: catches typos like `xp_reward` (snake_case) or `timebox_minutes` immediately instead of silently dropping them.
- **Defaults applied on parse (normalized output):**
  - `timeboxMinutes` → `60`
  - `stack.frontend` → `"react-vite"`
  - `stack.testRunner` → default runner for `(runtime, framework)` from Section 2 *(optional in input, always guaranteed present in parsed output)*
  - `healthcheck.intervalMs` → `1000`
  - `healthcheck.timeoutMs` → `30000`

---

## 5. Complete Valid Example (`assessment.yaml`)

```yaml
slug: ecommerce-sqlite-hardening
title: "ShopLite: SQL Indexing & Atomic Checkout"
version: "1.0.0"
difficulty: mid
timeboxMinutes: 60
xpReward: 150

stack:
  runtime: node
  framework: express
  orm: prisma
  database: sqlite
  frontend: react-vite
  testRunner: "node:test"

# Optional — computed as <registry>/<slug>:<profile>-<version> if omitted
image: "ghcr.io/rp-studio/ecommerce-sqlite-hardening:express-1.0.0"

healthcheck:
  url: "http://localhost:3001/api/health"
  intervalMs: 1000
  timeoutMs: 30000

commands:
  setup: "npm run db:setup"
  dev: "npm run dev"
  repro: "npm run repro"
  testBaseline: "npm run test:baseline"
```

---

## 6. Block 1 Done Criteria

- [ ] `@rp-studio/shared` builds cleanly (`npm run build`) emitting JS + `.d.ts` declarations into `shared/dist/`.
- [ ] Valid manifests for all **5 primary profiles** (`express`, `nestjs`, `node-http`, `dotnet`, `go`) parse cleanly with defaults populated (including inferred `testRunner`).
- [ ] Invalid manifests fail with clear field-level errors:
  - Missing required fields (`slug`, `title`, `version`, `difficulty`, `xpReward`, `stack`, `healthcheck.url`, `commands.*`)
  - Unknown keys at root or nested objects
  - Invalid `slug` format, invalid semver `version`, non-positive `xpReward` / `timeboxMinutes`
  - Mismatched stack pairings (e.g. `dotnet` + `jest`, `go` + `prisma`, `node` + `ef-core`)
  - Mismatched `image` repo or tag (wrong `slug`, wrong `<profile>`, or wrong `version`)
- [ ] `deriveStackProfile(stack)` and `buildImageRef(manifest, registry)` are exported and covered by unit tests.
- [ ] `npm test` runs and passes cleanly.
