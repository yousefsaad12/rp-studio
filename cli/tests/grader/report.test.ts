import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ATTEMPT_FILENAME,
  computeElapsedMinutes,
  LAST_REPORT_FILENAME,
  loadLastReport,
  saveLastReport,
} from "../../src/grader/report.js";
import {
  GRADER_REPORT_SCHEMA_VERSION,
  type GraderReport,
} from "../../src/grader/types.js";
import {
  saveStarterSnapshot,
  scanWorkspaceChanges,
} from "../../src/workspace/snapshot.js";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-report-test-"));
  tempDirs.push(dir);
  return dir;
}

function makeSampleReport(overrides: Partial<GraderReport> = {}): GraderReport {
  return {
    schemaVersion: GRADER_REPORT_SCHEMA_VERSION,
    slug: "clinic-appointment-hardening",
    title: "MedSlot: Atomic Appointment Booking",
    difficulty: "mid",
    stack: "express",
    testRunner: "node:test",
    ranAt: "2026-01-01T12:30:00.000Z",
    durationMs: 2_450,
    timeboxMinutes: 60,
    elapsedMinutes: 24.5,
    integrity: {
      ok: true,
      status: "verified",
      checkedFiles: 4,
      sealedAt: "2026-01-01T00:00:00.000Z",
    },
    baseline: {
      id: "baseline",
      kind: "baseline",
      path: "tests/baseline.test.mjs",
      status: "pass",
      passed: 3,
      failed: 0,
      skipped: 0,
      total: 3,
      weight: 0,
      earned: 0,
      exitCode: 0,
      durationMs: 500,
      failureNames: [],
      crashSnippet: [],
    },
    tasks: [
      {
        id: "task-1",
        kind: "task",
        path: ".grader/task-1.test.mjs",
        status: "pass",
        passed: 4,
        failed: 0,
        skipped: 0,
        total: 4,
        weight: 50,
        earned: 50,
        exitCode: 0,
        durationMs: 950,
        failureNames: [],
        crashSnippet: [],
      },
      {
        id: "task-2",
        kind: "task",
        path: ".grader/task-2.test.mjs",
        status: "fail",
        passed: 1,
        failed: 1,
        skipped: 0,
        total: 2,
        weight: 50,
        earned: 25,
        exitCode: 1,
        durationMs: 1_000,
        failureNames: ["rejects concurrent double booking"],
        crashSnippet: [],
      },
    ],
    score: { earned: 75, total: 100, percentage: 75 },
    passed: false,
    ...overrides,
  };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("saveLastReport & loadLastReport", () => {
  it("atomically saves and loads a valid GraderReport", async () => {
    const dir = await makeTempDir();
    const report = makeSampleReport();

    const saved = await saveLastReport(dir, report);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.reportPath).toBe(
      path.join(dir, ".grader", LAST_REPORT_FILENAME),
    );

    const loaded = await loadLastReport(dir);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.report).toEqual(report);
  });

  it("returns not-found when no report exists yet", async () => {
    const dir = await makeTempDir();
    const loaded = await loadLastReport(dir);

    expect(loaded.ok).toBe(false);
    if (loaded.ok) return;
    expect(loaded.kind).toBe("not-found");
    expect(loaded.message).toContain("Run 'rps test' first");
  });

  it("rejects corrupt JSON and invalid schemas", async () => {
    const dir = await makeTempDir();
    const graderDir = path.join(dir, ".grader");
    await mkdir(graderDir, { recursive: true });
    const reportPath = path.join(graderDir, LAST_REPORT_FILENAME);

    await writeFile(reportPath, "{ broken json", "utf8");
    const corrupt = await loadLastReport(dir);
    expect(corrupt.ok).toBe(false);
    if (!corrupt.ok) {
      expect(corrupt.kind).toBe("invalid-report");
      expect(corrupt.message).toContain("Corrupt JSON");
    }

    await writeFile(
      reportPath,
      JSON.stringify({ schemaVersion: 999, slug: "x" }),
      "utf8",
    );
    const badSchema = await loadLastReport(dir);
    expect(badSchema.ok).toBe(false);
    if (!badSchema.ok) {
      expect(badSchema.kind).toBe("invalid-report");
      expect(badSchema.message).toContain("Invalid grading report schema");
    }
  });
});

describe("computeElapsedMinutes", () => {
  it("prefers .grader/.attempt.json startedAt over .rp-studio/snapshot.json createdAt", async () => {
    const dir = await makeTempDir();
    await mkdir(path.join(dir, ".grader"), { recursive: true });
    await mkdir(path.join(dir, ".rp-studio"), { recursive: true });

    await writeFile(
      path.join(dir, ".grader", ATTEMPT_FILENAME),
      JSON.stringify({ startedAt: "2026-01-01T12:00:00.000Z" }),
      "utf8",
    );
    await writeFile(
      path.join(dir, ".rp-studio", "snapshot.json"),
      JSON.stringify({ createdAt: "2026-01-01T11:00:00.000Z" }),
      "utf8",
    );

    const nowMs = Date.parse("2026-01-01T12:18:30.000Z");
    expect(await computeElapsedMinutes(dir, nowMs)).toBe(18.5);
  });

  it("falls back to .rp-studio/snapshot.json createdAt when .attempt.json is missing", async () => {
    const dir = await makeTempDir();
    await mkdir(path.join(dir, ".rp-studio"), { recursive: true });
    await writeFile(
      path.join(dir, ".rp-studio", "snapshot.json"),
      JSON.stringify({ createdAt: "2026-01-01T11:15:00.000Z" }),
      "utf8",
    );

    const nowMs = Date.parse("2026-01-01T11:45:00.000Z");
    expect(await computeElapsedMinutes(dir, nowMs)).toBe(30);
  });

  it("returns null when neither timestamp exists and clamps future timestamps to 0", async () => {
    const dir = await makeTempDir();
    expect(await computeElapsedMinutes(dir, Date.now())).toBeNull();

    await mkdir(path.join(dir, ".grader"), { recursive: true });
    await writeFile(
      path.join(dir, ".grader", ATTEMPT_FILENAME),
      JSON.stringify({ startedAt: "2026-01-01T13:00:00.000Z" }),
      "utf8",
    );
    expect(
      await computeElapsedMinutes(dir, Date.parse("2026-01-01T12:00:00.000Z")),
    ).toBe(0);
  });
});

describe("workspace snapshot ignore integration", () => {
  it("ignores .grader/.last-report.json and .grader/.attempt.json in scanWorkspaceChanges", async () => {
    const dir = await makeTempDir();
    await mkdir(path.join(dir, "src"), { recursive: true });
    await writeFile(
      path.join(dir, "src", "app.ts"),
      "export const a = 1;\n",
      "utf8",
    );

    const snap = await saveStarterSnapshot(dir);
    expect(snap.ok).toBe(true);

    await saveLastReport(dir, makeSampleReport());
    await writeFile(
      path.join(dir, ".grader", ATTEMPT_FILENAME),
      JSON.stringify({ startedAt: "2026-01-01T12:00:00.000Z" }),
      "utf8",
    );

    const diff = await scanWorkspaceChanges(dir);
    expect(diff.ok).toBe(true);
    if (!diff.ok) return;
    expect(diff.changes).toEqual({ added: [], modified: [], deleted: [] });
  });
});

