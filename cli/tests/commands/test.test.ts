import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatTestReport,
  parseSuiteTimeoutOption,
  runTest,
} from "../../src/commands/test.js";
import { loadLastReport } from "../../src/grader/report.js";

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

async function createScenarioDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-test-cmd-"));
  tempDirs.push(dir);
  await mkdir(path.join(dir, ".grader"), { recursive: true });
  await mkdir(path.join(dir, "tests"), { recursive: true });
  await writeFile(
    path.join(dir, "assessment.yaml"),
    VALID_MANIFEST_YAML,
    "utf8",
  );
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

describe("parseSuiteTimeoutOption", () => {
  it("accepts integer timeouts between 1000 and 300000 ms and rejects invalid inputs", () => {
    expect(parseSuiteTimeoutOption("30000")).toEqual({
      ok: true,
      timeoutMs: 30_000,
    });
    expect(parseSuiteTimeoutOption("500").ok).toBe(false);
    expect(parseSuiteTimeoutOption("999999").ok).toBe(false);
    expect(parseSuiteTimeoutOption("abc").ok).toBe(false);
    expect(parseSuiteTimeoutOption("10.5").ok).toBe(false);
  });
});

describe("runTest & formatTestReport", () => {
  it("runs preflight + grading engine and formats a passing 100/100 scorecard", async () => {
    const dir = await createScenarioDir();
    const dockerClient = {
      checkDaemon: vi.fn().mockResolvedValue({ ok: true }),
    };
    const composeClient = {
      checkCompose: vi.fn().mockResolvedValue({ ok: true }),
      runOneShot: vi.fn().mockResolvedValue({
        ok: true,
        exitCode: 0,
        stdout: "# tests 4\n# pass 4\n# fail 0\n",
        stderr: "",
        timedOut: false,
      }),
    };

    const result = await runTest(
      { dir, timeoutMs: 15_000 },
      {
        dockerClient,
        composeClient,
        verifyIntegrity: vi.fn().mockResolvedValue({
          ok: true,
          status: "verified",
          checkedFiles: 2,
        }),
      },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.report.passed).toBe(true);
    expect(result.report.score).toEqual({
      earned: 100,
      total: 100,
      percentage: 100,
    });

    const formatted = formatTestReport(result.report);
    expect(formatted).toContain("Integrity: VERIFIED (2 files)");
    expect(formatted).toContain("[PASS]");
    expect(formatted).toContain("Score: 100 / 100 (100%) — PASSED");

    const persisted = await loadLastReport(dir);
    expect(persisted.ok).toBe(true);
    if (persisted.ok) {
      expect(persisted.report).toEqual(result.report);
    }
  });

  it("skips persisting .grader/.last-report.json when persistReport is false", async () => {
    const dir = await createScenarioDir();
    const result = await runTest(
      { dir },
      {
        dockerClient: { checkDaemon: vi.fn().mockResolvedValue({ ok: true }) },
        composeClient: {
          checkCompose: vi.fn().mockResolvedValue({ ok: true }),
          runOneShot: vi.fn().mockResolvedValue({
            ok: true,
            exitCode: 0,
            stdout: "# tests 1\n# pass 1\n# fail 0\n",
            stderr: "",
            timedOut: false,
          }),
        },
        verifyIntegrity: vi.fn().mockResolvedValue({
          ok: true,
          status: "verified",
          checkedFiles: 2,
        }),
        persistReport: false,
      },
    );

    expect(result.ok).toBe(true);
    const persisted = await loadLastReport(dir);
    expect(persisted.ok).toBe(false);
  });

  it("formats a tampered integrity failure clearly", async () => {
    const dir = await createScenarioDir();
    const dockerClient = {
      checkDaemon: vi.fn().mockResolvedValue({ ok: true }),
    };
    const composeClient = {
      checkCompose: vi.fn().mockResolvedValue({ ok: true }),
      runOneShot: vi.fn(),
    };

    const result = await runTest(
      { dir },
      {
        dockerClient,
        composeClient,
        verifyIntegrity: vi.fn().mockResolvedValue({
          ok: false,
          status: "tampered",
          tamperedFiles: [".grader/task-1.test.mjs"],
          message:
            "Sealed grading files were modified: .grader/task-1.test.mjs.",
        }),
      },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.report.passed).toBe(false);
    expect(composeClient.runOneShot).not.toHaveBeenCalled();

    const formatted = formatTestReport(result.report);
    expect(formatted).toContain("Integrity: TAMPERED");
    expect(formatted).toContain(".grader/task-1.test.mjs");
  });
});
