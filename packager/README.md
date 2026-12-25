# `@rp-studio/packager` (`rp-studio-pack`)

Private maintainer CLI that validates a scenario's `assessment.yaml`, stamps deterministic Linux Docker files (`Dockerfile`, `.dockerignore`, `docker-compose.yml`), and builds its runnable OCI image.

## Quick Start (from repo root)

```powershell
pnpm -r build
node packager/dist/index.js pack --help
node packager/dist/index.js pack ./scenarios/<slug> --dry-run
node packager/dist/index.js pack ./scenarios/<slug> --no-build
node packager/dist/index.js pack ./scenarios/<slug>
```

## Documentation

- **[SPEC.md](./SPEC.md)** — CLI contract, stack matrix, failure modes, and locked-in Mini-ADRs.
- **[ARCHITECTURE.md](./ARCHITECTURE.md)** — Mermaid flow diagram, file map, design patterns, and full CLI cheatsheet.
