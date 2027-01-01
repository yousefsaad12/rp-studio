# `@rp-studio/cli` (`rps` / `rp-studio`)

Candidate-facing CLI for inspecting, pulling, running, reproducing, and grading RP Studio backend engineering assessments.

## Prerequisites

- **Node.js 22+**
- **Docker 20.10+** (with **Docker Compose v2** for `up` / `down` / `repro`)

## Quick Start (from repo root)

```powershell
pnpm -r build
node cli/dist/index.js --help
node cli/dist/index.js info ./scenarios/<slug>
node cli/dist/index.js info ./scenarios/<slug> --json
node cli/dist/index.js info ./scenarios/<slug> --registry ghcr.io/<org>
```

## Documentation

- **[SPEC.md](./SPEC.md)** — CLI contract, locked-in Mini-ADRs, and in-depth security & cross-platform invariants.
- **[ARCHITECTURE.md](./ARCHITECTURE.md)** — Mermaid flow diagram, file map, design patterns, security controls by module, and build progress.
