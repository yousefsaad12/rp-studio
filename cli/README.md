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
- `rps down [dir] [-v, --volumes]` — Stop the scenario container cleanly (`--remove-orphans`), freeing ports and DB locks (works even if `assessment.yaml` is broken).
- `rps repro [dir]` — Run the scenario's live bug reproduction script (`manifest.commands.repro`) inside the running container and forward its exit code cleanly.
- `rps test [dir] [--json] [--timeout <ms>]` — Verify sealed `.grader/.integrity.json` checksums (fail-closed) and run baseline + task suites in isolated ephemeral Docker containers across `node:test`, `vitest`, `jest`, `dotnet-test`, and `go-test`; atomically persists `.grader/.last-report.json`.
- `rps report [dir] [--json]` — Display the persisted scorecard table, elapsed time vs. timebox, letter grade (`S`–`F`), and Codeforces-style performance rating/rank without re-running Docker.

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
node cli/dist/index.js repro ./my-attempt
node cli/dist/index.js test ./my-attempt
node cli/dist/index.js report ./my-attempt
node cli/dist/index.js report ./my-attempt --json
node cli/dist/index.js down ./my-attempt
```

## Documentation

- **[DOCS.md](./DOCS.md)** — Plain-English developer guide explaining every folder, file, command, and the grading/rating flow.
- **[SPEC.md](./SPEC.md)** — Full command contracts, locked-in Mini-ADRs, security invariants, cross-platform matrix, and step-by-step build plans.
- **[ARCHITECTURE.md](./ARCHITECTURE.md)** — Mermaid architecture diagram, end-to-end `rps pull` flow, file map, design patterns, security controls, and build log.
