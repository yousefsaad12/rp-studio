import type { Difficulty, StackProfile } from "@rp-studio/shared";
import {
  GRADER_REPORT_SCHEMA_VERSION,
  type GraderReport,
  type GraderTestRunner,
  type IntegrityCheckResult,
  type SuiteKind,
  type SuiteResult,
  type SuiteStatus,
} from "./types.js";

const STACK_PROFILES: readonly StackProfile[] = [
  "express",
  "nestjs",
  "node-http",
  "dotnet",
  "go",
];
const TEST_RUNNERS: readonly GraderTestRunner[] = [
  "node:test",
  "vitest",
  "jest",
  "dotnet-test",
  "go-test",
];
const DIFFICULTIES: readonly Difficulty[] = [
  "entry",
  "junior",
  "mid",
  "senior",
];
const SUITE_KINDS: readonly SuiteKind[] = ["baseline", "task"];
const SUITE_STATUSES: readonly SuiteStatus[] = [
  "pass",
  "fail",
  "crash",
  "timeout",
];

export function isPlainRecord(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isOneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
): value is T {
  return (
    typeof value === "string" &&
    allowed.some((candidate) => candidate === value)
  );
}

function parseIntegrity(raw: unknown): IntegrityCheckResult | null {
  if (!isPlainRecord(raw) || typeof raw.ok !== "boolean") return null;

  if (raw.ok) {
    if (raw.status !== "verified" || !isFiniteNumber(raw.checkedFiles)) {
      return null;
    }
    if (raw.sealedAt !== undefined && typeof raw.sealedAt !== "string") {
      return null;
    }
    return {
      ok: true,
      status: "verified",
      checkedFiles: raw.checkedFiles,
      ...(raw.sealedAt !== undefined ? { sealedAt: raw.sealedAt } : {}),
    };
  }

  if (
    !isOneOf(raw.status, ["tampered", "missing", "invalid"] as const) ||
    !isStringArray(raw.tamperedFiles) ||
    typeof raw.message !== "string"
  ) {
    return null;
  }

  return {
    ok: false,
    status: raw.status,
    tamperedFiles: raw.tamperedFiles,
    message: raw.message,
  };
}

function parseSuiteResult(raw: unknown): SuiteResult | null {
  if (!isPlainRecord(raw)) return null;
  if (
    typeof raw.id !== "string" ||
    !isOneOf(raw.kind, SUITE_KINDS) ||
    typeof raw.path !== "string" ||
    !isOneOf(raw.status, SUITE_STATUSES) ||
    !isFiniteNumber(raw.passed) ||
    !isFiniteNumber(raw.failed) ||
    !isFiniteNumber(raw.skipped) ||
    !isFiniteNumber(raw.total) ||
    !isFiniteNumber(raw.weight) ||
    !isFiniteNumber(raw.earned) ||
    (raw.exitCode !== null && !isFiniteNumber(raw.exitCode)) ||
    !isFiniteNumber(raw.durationMs) ||
    !isStringArray(raw.failureNames) ||
    !isStringArray(raw.crashSnippet)
  ) {
    return null;
  }

  return {
    id: raw.id,
    kind: raw.kind,
    path: raw.path,
    status: raw.status,
    passed: raw.passed,
    failed: raw.failed,
    skipped: raw.skipped,
    total: raw.total,
    weight: raw.weight,
    earned: raw.earned,
    exitCode: raw.exitCode,
    durationMs: raw.durationMs,
    failureNames: raw.failureNames,
    crashSnippet: raw.crashSnippet,
  };
}

export function parseGraderReport(raw: unknown): GraderReport | null {
  if (!isPlainRecord(raw)) return null;
  if (raw.schemaVersion !== GRADER_REPORT_SCHEMA_VERSION) return null;
  if (
    typeof raw.slug !== "string" ||
    typeof raw.title !== "string" ||
    !isOneOf(raw.stack, STACK_PROFILES) ||
    !isOneOf(raw.testRunner, TEST_RUNNERS) ||
    typeof raw.ranAt !== "string" ||
    !isFiniteNumber(raw.durationMs) ||
    typeof raw.passed !== "boolean"
  ) {
    return null;
  }

  if (
    raw.difficulty !== undefined &&
    !isOneOf(raw.difficulty, DIFFICULTIES)
  ) {
    return null;
  }
  if (
    raw.timeboxMinutes !== undefined &&
    !isFiniteNumber(raw.timeboxMinutes)
  ) {
    return null;
  }
  if (
    raw.elapsedMinutes !== undefined &&
    raw.elapsedMinutes !== null &&
    !isFiniteNumber(raw.elapsedMinutes)
  ) {
    return null;
  }

  const integrity = parseIntegrity(raw.integrity);
  if (integrity === null) return null;

  let baseline: SuiteResult | null = null;
  if (raw.baseline !== null) {
    baseline = parseSuiteResult(raw.baseline);
    if (baseline === null) return null;
  }

  if (!Array.isArray(raw.tasks)) return null;
  const tasks: SuiteResult[] = [];
  for (const item of raw.tasks) {
    const suite = parseSuiteResult(item);
    if (suite === null) return null;
    tasks.push(suite);
  }

  if (
    !isPlainRecord(raw.score) ||
    !isFiniteNumber(raw.score.earned) ||
    !isFiniteNumber(raw.score.total) ||
    !isFiniteNumber(raw.score.percentage)
  ) {
    return null;
  }

  return {
    schemaVersion: GRADER_REPORT_SCHEMA_VERSION,
    slug: raw.slug,
    title: raw.title,
    ...(raw.difficulty !== undefined ? { difficulty: raw.difficulty } : {}),
    stack: raw.stack,
    testRunner: raw.testRunner,
    ranAt: raw.ranAt,
    durationMs: raw.durationMs,
    ...(raw.timeboxMinutes !== undefined
      ? { timeboxMinutes: raw.timeboxMinutes }
      : {}),
    ...(raw.elapsedMinutes !== undefined
      ? { elapsedMinutes: raw.elapsedMinutes }
      : {}),
    integrity,
    baseline,
    tasks,
    score: {
      earned: raw.score.earned,
      total: raw.score.total,
      percentage: raw.score.percentage,
    },
    passed: raw.passed,
  };
}

