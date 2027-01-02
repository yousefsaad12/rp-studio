# `@rp-studio/cli` (`rps` / `rp-studio`)

Candidate-facing, cross-platform CLI for inspecting, pulling, running, reproducing, and grading RP Studio backend engineering assessments.

## Prerequisites & Platforms

- **OS:** Windows (`win32`), macOS (`darwin`, Intel & Apple Silicon via Rosetta/QEMU until multi-arch in Block 8), and Linux (`linux`).
- **Node.js 22+**
- **Docker 20.10+** (with **Docker Compose v2** for `up` / `down` / `repro`)

## Available Commands (Current)

- `rps info [dir] [--json] [--registry <url>]` — Inspect `assessment.yaml`, stack profile, commands, and resolved Docker image.
- `rps pull <slug> --stack <stack> [--version <semver>] [--dir <path>] [--registry <url>] [--no-pull] [--force]` — Pull a scenario image, atomically extract its clean starter workspace, and save an offline starter snapshot.
- `rps diff [dir] [--stat] [--json]` — Show added/modified/deleted files and unified line diffs against the initial starter snapshot.
- `rps reset [dir] [-y, --yes]` — Restore modified/deleted starter files, delete added files, and wipe runtime `*.db*` files (shows dry-run preview unless `--yes` is passed).
- `rps up [dir] [--build]` — Start the scenario container detached (`--no-build` by default), poll `/api/health` with fast crash detection + tail logs on failure, and print the ready React UI & API URLs.
- *In progress (Block 5):* `rps down`, `rps repro` (next up on `feat/cli-runtime`).

## Quick Start (from repo root)

```powershell
pnpm -r build
pnpm --filter @rp-studio/cli test

node cli/dist/index.js --help
node cli/dist/index.js info ./scenarios/<slug>
node cli/dist/index.js info ./scenarios/<slug> --json
node cli/dist/index.js pull <slug> --stack express
node cli/dist/index.js pull <slug> --stack express --no-pull --dir ./my-attempt
node cli/dist/index.js diff ./my-attempt
node cli/dist/index.js diff ./my-attempt --stat
node cli/dist/index.js reset ./my-attempt --yes
node cli/dist/index.js up ./my-attempt
```

## Documentation

- **[SPEC.md](./SPEC.md)** — Full command contracts, locked-in Mini-ADRs, security invariants, cross-platform matrix, and Block 4 build plan.
- **[ARCHITECTURE.md](./ARCHITECTURE.md)** — Mermaid architecture diagram, end-to-end `rps pull` flow, file map, design patterns, security controls, and build log.
