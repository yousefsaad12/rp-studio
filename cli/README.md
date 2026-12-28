# `@rp-studio/cli` (`rps` / `rp-studio`)

Candidate-facing CLI for inspecting, pulling, running, reproducing, and grading RP Studio backend engineering assessments.

## Quick Start (from repo root)

```powershell
pnpm -r build
node cli/dist/index.js --help
node cli/dist/index.js info ./scenarios/<slug>
node cli/dist/index.js info ./scenarios/<slug> --json
node cli/dist/index.js info ./scenarios/<slug> --registry ghcr.io/<org>
```

## Documentation

- **[SPEC.md](./SPEC.md)** — CLI contract, planned candidate commands, and locked-in Mini-ADRs.
- **[ARCHITECTURE.md](./ARCHITECTURE.md)** — Mermaid flow diagram, file map, design patterns, and living build progress.
