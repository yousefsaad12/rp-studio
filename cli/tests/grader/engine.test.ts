import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AssessmentManifest } from "@rp-studio/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ComposeOneShotResult } from "../../src/docker/compose.js";
import {
  computeTaskWeights,
  runGradingEngine,
} from "../../src/grader/engine.js";

const SAMPLE_MANIFEST: AssessmentManifest = {
  slug: "clinic-appointment-hardening",
  title: "MedSlot: Atomic Appointment Booking",
  version: "1.0.0",
  difficulty: "mid",
  timeboxMinutes: 60,
  xpReward: 150,
  stack: {
    runtime: "node",
    framework: "express",
    orm: "prisma",
    database: "sqlite",
    frontend: "react-vite",
    testRunner: "node:test",
  },
  healthcheck: {
    url: "http://localhost:3001/api/health",
    intervalMs: 1000,
    timeoutMs: 30000,
  },
  commands: {
    dev: "npm run dev",
    repro: "npm run repro",
    testBaseline: "npm run test:baseline",
  },
};

const tempDirs: string[] = [];

async function createGraderDir(taskFiles: readonly string[]): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-engine-"));
  tempDirs.push(dir);
  await mkdir(path.join(dir, ".grader"), { recursive: true });
  await mkdir(path.join(dir, "tests"), { recursive: true });
  await writeFile(
    path.join(dir, "tests", "baseline.test.mjs"),
    "// baseline\n",
    "utf8",
  );
  for (const name of taskFiles) {
    await writeFile(path.join(dir, ".grader", name), "// task\n", "utf8");
  }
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

describe("computeTaskWeights", () => {
  it("distributes 100 points evenly across task suites", () => {
    expect(computeTaskWeights(0)).toEqual([]);
    expect(computeTaskWeights(1)).toEqual([100]);
    expect(computeTaskWeights(2)).toEqual([50, 50]);
    expect(computeTaskWeights(3)).toEqual([34, 33, 33]);
  });
});

describe("runGradingEngine", () => {
  it("fails closed without executing any container when integrity check fails", async () => {
    const dir = await createGraderDir(["task-1.test.mjs"]);
    const runOneShot = vi.fn();

    const result = await runGradingEngine(
      { dir, manifest: SAMPLE_MANIFEST },
      {
        composeClient: { runOneShot },
        verifyIntegrity: vi.fn().mockResolvedValue({
          ok: false,
          status: "tampered",
          tamperedFiles: [".grader/task-1.test.mjs"],
          message: "Sealed grading files were modified.",
        }),
      },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.report.passed).toBe(false);
    expect(result.report.score).toEqual({ earned: 0, total: 100, percentage: 0 });
    expect(result.report.tasks).toEqual([]);
    expect(runOneShot).not.toHaveBeenCalled();
  });

  it("scores 100/100 when baseline and all task suites pass", async () => {
    const dir = await createGraderDir(["task-1.test.mjs", "task-2.test.mjs"]);
    const runOneShot = vi
      .fn<
        (
          projectDir: string,
          service: string,
          command: string,
          timeoutMs: number,
        ) => Promise<ComposeOneShotResult>
      >()
      .mockResolvedValue({
        ok: true,
        exitCode: 0,
        stdout: "# tests 3\n# pass 3\n# fail 0\n",
        stderr: "",
        timedOut: false,
      });

    const result = await runGradingEngine(
      { dir, manifest: SAMPLE_MANIFEST },
      {
        composeClient: { runOneShot },
        verifyIntegrity: vi.fn().mockResolvedValue({
          ok: true,
          status: "verified",
          checkedFiles: 3,
        }),
      },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.report.passed).toBe(true);
    expect(result.report.baseline?.status).toBe("pass");
    expect(result.report.tasks.map((t) => [t.id, t.status, t.earned])).toEqual([
      ["task-1", "pass", 50],
      ["task-2", "pass", 50],
    ]);
    expect(result.report.score).toEqual({
      earned: 100,
      total: 100,
      percentage: 100,
    });
  });

  it("handles pass, fail, crash, and timeout suites in one run without hanging", async () => {
    const dir = await createGraderDir([
      "task-1.test.mjs",
      "task-2.test.mjs",
      "task-3.test.mjs",
    ]);
    const runOneShot = vi
      .fn<
        (
          projectDir: string,
          service: string,
          command: string,
          timeoutMs: number,
        ) => Promise<ComposeOneShotResult>
      >()
      // baseline: pass
      .mockResolvedValueOnce({
        ok: true,
        exitCode: 0,
        stdout: "# tests 2\n# pass 2\n# fail 0\n",
        stderr: "",
        timedOut: false,
      })
      // task-1 (weight 34): fail 1 of 2 -> 17 pts
      .mockResolvedValueOnce({
        ok: true,
        exitCode: 1,
        stdout: "not ok 2 - double booking\n# tests 2\n# pass 1\n# fail 1\n",
        stderr: "",
        timedOut: false,
      })
      // task-2 (weight 33): crash -> 0 pts
      .mockResolvedValueOnce({
        ok: true,
        exitCode: 1,
        stdout: "",
        stderr: "SyntaxError: Unexpected token",
        timedOut: false,
      })
      // task-3 (weight 33): timeout (Linux exit 124) -> 0 pts
      .mockResolvedValueOnce({
        ok: true,
        exitCode: 124,
        stdout: "hanging loop...",
        stderr: "",
        timedOut: false,
      });

    const result = await runGradingEngine(
      { dir, manifest: SAMPLE_MANIFEST },
      {
        composeClient: { runOneShot },
        verifyIntegrity: vi.fn().mockResolvedValue({
          ok: true,
          status: "verified",
          checkedFiles: 4,
        }),
      },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.report.passed).toBe(false);
    expect(result.report.tasks.map((t) => [t.id, t.status, t.earned])).toEqual([
      ["task-1", "fail", 17],
      ["task-2", "crash", 0],
      ["task-3", "timeout", 0],
    ]);
    expect(result.report.tasks[0]?.failureNames).toEqual(["double booking"]);
    expect(result.report.tasks[1]?.crashSnippet).toEqual([
      "SyntaxError: Unexpected token",
    ]);
    expect(result.report.score).toEqual({
      earned: 17,
      total: 100,
      percentage: 17,
    });
  });
});
