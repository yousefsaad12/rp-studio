# `@rp-studio/cli` — Candidate CLI Specification

> **Scope:** Public, candidate-facing CLI (`rp-studio`) for pulling, running, inspecting, testing, and submitting RP Studio scenarios (**Blocks 3–8** and **Milestone 2**).
>
> **Boundary (Maintainer Split):** Scenario packaging and Docker image building (`pack`) were intentionally split into the private maintainer package **`@rp-studio/packager`** (`packager/SPEC.md`). `@rp-studio/cli` stays strictly candidate-focused so `--help` and the published npm binary never expose internal authoring/publishing workflows.

---

## Planned Candidate Commands

- **Block 3:** `rp-studio info [dir]` — Load `assessment.yaml` via `@rp-studio/shared` and display title, stack, difficulty, version, and XP reward.
- **Block 4:** `rp-studio pull <slug> --stack=<stack>`, `rp-studio diff`, `rp-studio reset` — Download pre-built scenario image + extract starter workspace, diff edits, and reset cleanly.
- **Block 5:** `rp-studio up`, `rp-studio down`, `rp-studio repro` — Manage Docker Compose lifecycle, wait for `/api/health`, and run the live reproduction script.
- **Block 6:** `rp-studio test` — Multi-runner local grader inside the container with integrity verification and timeout capture.
- **Block 7:** `rp-studio report`, `rp-studio hint`, `rp-studio debrief` — Scorecard persistence, progressive hints, and post-attempt debrief.
- **Milestone 2:** `rp-studio login`, `rp-studio submit` — Authenticate and sync verified score & XP online.

> Detailed per-block specs for `cli/` will be locked in as we begin **Block 3**.
