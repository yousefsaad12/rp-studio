# `@rp-studio/shared`

Pure TypeScript contract & validation package (zero filesystem or network I/O) shared across `@rp-studio/packager`, `@rp-studio/cli`, and future web/API packages.

## Quick Start (from repo root)

```powershell
pnpm --filter @rp-studio/shared build
pnpm --filter @rp-studio/shared test
```

## Main Exports

- `safeParseAssessmentYaml(yamlText)` / `parseAssessmentYaml(yamlText)` — strict YAML + Zod manifest validation
- `deriveStackProfile(stack)` — maps `(runtime, framework)` → `StackProfile`
- `buildImageRef(manifest, registry)` — computes `<registry>/<slug>:<profile>-<version>`
- Strict Zod schemas & inferred TypeScript types (`AssessmentManifest`, `StackConfig`, `StackProfile`, etc.)

## Documentation

- **[SPEC.md](./SPEC.md)** — `assessment.yaml` field contract, stack compatibility matrix, defaults, and image rules.
- **[ARCHITECTURE.md](./ARCHITECTURE.md)** — Mermaid diagram, file map, design patterns, and verification checklist.
