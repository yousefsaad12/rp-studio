import { describe, expect, it } from "vitest";
import {
  DIFFICULTY_BASE_RATING,
  evaluateAttemptRating,
  getCodeforcesRank,
} from "../../src/grader/rating.js";
import {
  GRADER_REPORT_SCHEMA_VERSION,
  type GraderReport,
} from "../../src/grader/types.js";

function makeReport(overrides: Partial<GraderReport> = {}): GraderReport {
  return {
    schemaVersion: GRADER_REPORT_SCHEMA_VERSION,
    slug: "clinic-appointment-hardening",
    title: "MedSlot: Atomic Appointment Booking",
    difficulty: "mid",
    stack: "express",
    testRunner: "node:test",
    ranAt: "2026-01-01T12:30:00.000Z",
    durationMs: 2_000,
    timeboxMinutes: 60,
    elapsedMinutes: 30,
    integrity: { ok: true, status: "verified", checkedFiles: 3 },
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
    tasks: [],
    score: { earned: 100, total: 100, percentage: 100 },
    passed: true,
    ...overrides,
  };
}

describe("getCodeforcesRank", () => {
  it("maps numeric ratings to classic Codeforces rank bands", () => {
    expect(getCodeforcesRank(0)).toBe("Unrated");
    expect(getCodeforcesRank(1199)).toBe("Newbie");
    expect(getCodeforcesRank(1200)).toBe("Pupil");
    expect(getCodeforcesRank(1400)).toBe("Specialist");
    expect(getCodeforcesRank(1600)).toBe("Expert");
    expect(getCodeforcesRank(1900)).toBe("Candidate Master");
    expect(getCodeforcesRank(2100)).toBe("Master");
  });
});

describe("evaluateAttemptRating", () => {
  it("awards Grade S and speed bonus for 100% within timebox", () => {
    const evalResult = evaluateAttemptRating(
      makeReport({ difficulty: "mid", timeboxMinutes: 60, elapsedMinutes: 30 }),
    );
    expect(evalResult).toEqual({
      grade: "S",
      label: "Mastered",
      baseRating: DIFFICULTY_BASE_RATING.mid,
      performanceRating: 1600,
      rank: "Expert",
    });
  });

  it("downgrades 100% over timebox to Grade A with overtime penalty", () => {
    const evalResult = evaluateAttemptRating(
      makeReport({ difficulty: "mid", timeboxMinutes: 60, elapsedMinutes: 90 }),
    );
    expect(evalResult).toEqual({
      grade: "A",
      label: "Strong (Over Timebox)",
      baseRating: 1500,
      performanceRating: 1440,
      rank: "Specialist",
    });
  });

  it("scales partial scores cleanly across grades and sets 0% to Unrated", () => {
    const solid = evaluateAttemptRating(
      makeReport({
        difficulty: "mid",
        score: { earned: 75, total: 100, percentage: 75 },
        passed: false,
      }),
    );
    expect(solid.grade).toBe("B");
    expect(solid.performanceRating).toBe(1350);
    expect(solid.rank).toBe("Pupil");

    const zero = evaluateAttemptRating(
      makeReport({
        score: { earned: 0, total: 100, percentage: 0 },
        passed: false,
      }),
    );
    expect(zero.grade).toBe("F");
    expect(zero.performanceRating).toBe(0);
    expect(zero.rank).toBe("Unrated");
  });

  it("caps grade at D and penalizes rating when baseline regresses", () => {
    const report = makeReport({
      difficulty: "mid",
      baseline: {
        id: "baseline",
        kind: "baseline",
        path: "tests/baseline.test.mjs",
        status: "fail",
        passed: 2,
        failed: 1,
        skipped: 0,
        total: 3,
        weight: 0,
        earned: 0,
        exitCode: 1,
        durationMs: 500,
        failureNames: ["breaks existing endpoint"],
        crashSnippet: [],
      },
      score: { earned: 100, total: 100, percentage: 100 },
      passed: false,
    });
    const evalResult = evaluateAttemptRating(report);
    expect(evalResult.grade).toBe("D");
    expect(evalResult.label).toBe("Baseline Regressed");
    expect(evalResult.performanceRating).toBe(1300);
    expect(evalResult.rank).toBe("Pupil");
  });

  it("returns Grade F and Unrated (0) when integrity fails", () => {
    const evalResult = evaluateAttemptRating(
      makeReport({
        difficulty: "senior",
        integrity: {
          ok: false,
          status: "tampered",
          tamperedFiles: [".grader/task-1.test.mjs"],
          message: "Tampered",
        },
        score: { earned: 0, total: 100, percentage: 0 },
        passed: false,
      }),
    );
    expect(evalResult).toEqual({
      grade: "F",
      label: "Invalid (Integrity Failed)",
      baseRating: 1900,
      performanceRating: 0,
      rank: "Unrated",
    });
  });

  it("falls back to default base rating when difficulty or elapsed time is absent", () => {
    const report = makeReport({
      difficulty: undefined,
      elapsedMinutes: null,
    });
    const evalResult = evaluateAttemptRating(report);
    expect(evalResult.baseRating).toBe(1200);
    expect(evalResult.grade).toBe("S");
    expect(evalResult.performanceRating).toBe(1200);
    expect(evalResult.rank).toBe("Pupil");
  });
});

