import type { Difficulty, StackConfig, StackProfile } from "@rp-studio/shared";

export type GraderTestRunner = StackConfig["testRunner"];

export const GRADER_REPORT_SCHEMA_VERSION = 1;

export type SuiteStatus = "pass" | "fail" | "crash" | "timeout";
export type SuiteKind = "baseline" | "task";
export type IntegrityStatus = "verified" | "tampered" | "missing" | "invalid";

export type IntegrityCheckResult =
  | {
      ok: true;
      status: "verified";
      checkedFiles: number;
      sealedAt?: string;
    }
  | {
      ok: false;
      status: "tampered" | "missing" | "invalid";
      tamperedFiles: string[];
      message: string;
    };

export interface ParsedRunnerOutput {
  passed: number;
  failed: number;
  skipped: number;
  total: number;
  failureNames: string[];
  crashedHint?: boolean;
}

export interface SuiteResult {
  id: string;
  kind: SuiteKind;
  path: string;
  status: SuiteStatus;
  passed: number;
  failed: number;
  skipped: number;
  total: number;
  weight: number;
  earned: number;
  exitCode: number | null;
  durationMs: number;
  failureNames: string[];
  crashSnippet: string[];
}

export interface GraderScoreSummary {
  earned: number;
  total: number;
  percentage: number;
}

export interface GraderReport {
  schemaVersion: 1;
  slug: string;
  title: string;
  difficulty?: Difficulty;
  stack: StackProfile;
  testRunner: GraderTestRunner;
  ranAt: string;
  durationMs: number;
  timeboxMinutes?: number;
  elapsedMinutes?: number | null;
  integrity: IntegrityCheckResult;
  baseline: SuiteResult | null;
  tasks: SuiteResult[];
  score: GraderScoreSummary;
  passed: boolean;
}
