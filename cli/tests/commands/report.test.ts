import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatScorecardTable, runReport } from "../../src/commands/report.js";
import { runTest } from "../../src/commands/test.js";
import {
  GRADER_REPORT_SCHEMA_VERSION,
  type GraderReport,
} from "../../src/grader/types.js";

const VALID_MANIFEST_YAML = `slug: clinic-appointment-hardening
title: "MedSlot: Atomic Appointment Booking"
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

healthcheck:
  url: "http://localhost:3001/api/health"
  intervalMs: 1000
  timeoutMs: 30000

commands:
  dev: "npm run dev"
  repro: "npm run repro"
  testBaseline: "npm run test:baseline"
`;

const tempDirs: string[] = [];

async function makeScenarioDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-report-cmd-"));
  tempDirs.push(dir);
  await mkdir(path.join(dir, ".grader"), { recursive: true });
  await mkdir(path.join(dir, "tests"), { recursive: true });
  await writeFile(path.join(dir, "assessment.yaml"), VALID_MANIFEST_YAML, "utf8");
  await writeFile(
    path.join(dir, "docker-compose.yml"),
    "services:\n  app:\n    image: demo:1.0.0\n",
    "utf8",
  );
  await writeFile(
    path.join(dir, "tests", "baseline.test.mjs"),
    "// baseline\n",
    "utf8",
  );
  await writeFile(
    path.join(dir, ".grader", "task-1.test.mjs"),
    "// task-1\n",
    "utf8",
  );
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("runReport & formatScorecardTable", () => {
  it("loads the report persisted by runTest and renders grade + Codeforces performance rating", async () => {
    const dir = await makeScenarioDir();
    await writeFile(
      path.join(dir, ".grader", ".attempt.json"),
      JSON.stringify({ startedAt: "2026-01-01T12:00:00.000Z" }),
      "utf8",
    );

    const testResult = await runTest(
      { dir },
      {
        dockerClient: { checkDaemon: vi.fn().mockResolvedValue({ ok: true }) },
        composeClient: {
          checkCompose: vi.fn().mockResolvedValue({ ok: true }),
          runOneShot: vi.fn().mockResolvedValue({
            ok: true,
            exitCode: 0,
            stdout: "# tests 3\n# pass 3\n# fail 0\n",
            stderr: "",
            timedOut: false,
          }),
        },
        verifyIntegrity: vi.fn().mockResolvedValue({
          ok: true,
          status: "verified",
          checkedFiles: 2,
        }),
        nowFn: () => Date.parse("2026-01-01T12:30:00.000Z"),
      },
    );
    expect(testResult.ok).toBe(true);

    const reportResult = await runReport({ dir });
    expect(reportResult.ok).toBe(true);
    if (!reportResult.ok) return;

    expect(reportResult.report.difficulty).toBe("mid");
    expect(reportResult.report.elapsedMinutes).toBe(30);
    expect(reportResult.report.timeboxMinutes).toBe(60);
    expect(reportResult.evaluation).toEqual({
      grade: "S",
      label: "Mastered",
      baseRating: 1500,
      performanceRating: 1600,
      rank: "Expert",
    });

    const table = formatScorecardTable(
      reportResult.report,
      reportResult.evaluation,
    );
    expect(table).toContain("Scorecard: MedSlot: Atomic Appointment Booking");
    expect(table).toContain("Difficulty:  mid (1500 base)");
    expect(table).toContain("Elapsed:     30.0 min / 60 min");
    expect(table).toContain("Integrity:   VERIFIED (2 files)");
    expect(table).toContain("baseline");
    expect(table).toContain("task-1");
    expect(table).toContain("Score:       100 / 100 (100%) — PASSED");
    expect(table).toContain("Grade:       S (Mastered)");
    expect(table).toContain("Performance: 1600 (Expert)");
  });

  it("renders failure names, crash snippets, and tampered integrity banners cleanly", () => {
    const failingReport: GraderReport = {
      schemaVersion: GRADER_REPORT_SCHEMA_VERSION,
      slug: "demo",
      title: "Demo Scenario",
      difficulty: "mid",
      stack: "express",
      testRunner: "node:test",
      ranAt: "2026-01-01T12:00:00.000Z",
      durationMs: 1_500,
      timeboxMinutes: 60,
      elapsedMinutes: null,
      integrity: { ok: true, status: "verified", checkedFiles: 1 },
      baseline: null,
      tasks: [
        {
          id: "task-1",
          kind: "task",
          path: ".grader/task-1.test.mjs",
          status: "crash",
          passed: 0,
          failed: 1,
          skipped: 0,
          total: 1,
          weight: 100,
          earned: 0,
          exitCode: 1,
          durationMs: 1_200,
          failureNames: ["prevents race condition"],
          crashSnippet: ["ReferenceError: bookingTx is not defined"],
        },
      ],
      score: { earned: 0, total: 100, percentage: 0 },
      passed: false,
    };

    const failText = formatScorecardTable(failingReport);
    expect(failText).toContain("Elapsed:     N/A (timebox: 60 min)");
    expect(failText).toContain("Failures in task-1:");
    expect(failText).toContain("- prevents race condition");
    expect(failText).toContain("Output from task-1 (crash):");
    expect(failText).toContain("| ReferenceError: bookingTx is not defined");
    expect(failText).toContain("Grade:       F (Incomplete)");
    expect(failText).toContain("Performance: 0 (Unrated)");

    const tamperedReport: GraderReport = {
      ...failingReport,
      integrity: {
        ok: false,
        status: "tampered",
        tamperedFiles: [".grader/task-1.test.mjs"],
        message: "Sealed grading files were modified: .grader/task-1.test.mjs.",
      },
      tasks: [],
    };
    const tamperedText = formatScorecardTable(tamperedReport);
    expect(tamperedText).toContain("Integrity:   TAMPERED");
    expect(tamperedText).toContain("Grade:       F (Invalid (Integrity Failed))");
  });

  it("returns not-found when no grading run has been persisted yet", async () => {
    const dir = await makeScenarioDir();
    const res = await runReport({ dir });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe("not-found");
      expect(res.message).toContain("Run 'rps test' first");
    }
  });
});

