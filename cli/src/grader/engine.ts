import { lstat, readdir } from "node:fs/promises";
import path from "node:path";
import { deriveStackProfile, type AssessmentManifest } from "@rp-studio/shared";
import {
  DEFAULT_APP_SERVICE,
  defaultComposeClient,
  type ComposeClient,
} from "../docker/compose.js";
import { GRADER_DIR_NAME, verifyIntegrity } from "./integrity.js";
import { classifySuiteExecution } from "./parsers.js";
import { computeElapsedMinutes } from "./report.js";
import { getTestRunnerAdapter, type TestRunnerAdapter } from "./runners.js";
import {
  GRADER_REPORT_SCHEMA_VERSION,
  type GraderReport,
  type IntegrityCheckResult,
  type SuiteKind,
  type SuiteResult,
} from "./types.js";

export const DEFAULT_SUITE_TIMEOUT_MS = 30_000;
const NODE_BASELINE_FILE = "tests/baseline.test.mjs";

export interface GradingEngineOptions {
  dir: string;
  manifest: AssessmentManifest;
  timeoutMs?: number;
}

export interface GradingEngineDependencies {
  composeClient?: Pick<ComposeClient, "runOneShot">;
  verifyIntegrity?: (dir: string) => Promise<IntegrityCheckResult>;
  nowFn?: () => number;
}

export type GradingEngineResult =
  | { ok: true; report: GraderReport }
  | { ok: false; message: string };

export function computeTaskWeights(taskCount: number): number[] {
  if (taskCount <= 0) return [];
  const base = Math.floor(100 / taskCount);
  const remainder = 100 - base * taskCount;
  return Array.from({ length: taskCount }, (_, i) =>
    i < remainder ? base + 1 : base,
  );
}

export async function discoverTaskSuites(
  workspaceDir: string,
  adapter: TestRunnerAdapter,
): Promise<string[]> {
  const graderDir = path.join(path.resolve(workspaceDir), GRADER_DIR_NAME);
  try {
    const entries = await readdir(graderDir, { withFileTypes: true });
    return entries
      .filter(
        (entry) =>
          !entry.isSymbolicLink() &&
          entry.isFile() &&
          adapter.isTaskSuiteFile(entry.name),
      )
      .map((entry) => `${GRADER_DIR_NAME}/${entry.name}`)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

async function hasRegularFile(absPath: string): Promise<boolean> {
  try {
    const stats = await lstat(absPath);
    return !stats.isSymbolicLink() && stats.isFile();
  } catch {
    return false;
  }
}

function suiteIdFromPath(relPath: string): string {
  return path.posix
    .basename(relPath)
    .replace(/\.(?:test|spec)\.(?:mjs|cjs|js|ts)$/i, "")
    .replace(/_test\.go$/i, "")
    .replace(/\.cs$/i, "");
}

function computeEarnedPoints(
  status: SuiteResult["status"],
  passed: number,
  total: number,
  weight: number,
): number {
  if (weight <= 0) return 0;
  if (status === "pass") return weight;
  if (status === "fail" && total > 0) {
    return Math.round((passed / total) * weight);
  }
  return 0;
}

export async function runGradingEngine(
  options: GradingEngineOptions,
  deps: GradingEngineDependencies = {},
): Promise<GradingEngineResult> {
  const composeClient = deps.composeClient ?? defaultComposeClient;
  const checkIntegrity = deps.verifyIntegrity ?? verifyIntegrity;
  const nowFn = deps.nowFn ?? Date.now;

  const resolvedDir = path.resolve(options.dir);
  const timeoutMs = options.timeoutMs ?? DEFAULT_SUITE_TIMEOUT_MS;
  const { manifest } = options;
  const stack = deriveStackProfile(manifest.stack);
  const testRunner = manifest.stack.testRunner;
  const adapter = getTestRunnerAdapter(testRunner);
  const startMs = nowFn();
  const elapsedMinutes = await computeElapsedMinutes(resolvedDir, startMs);

  const integrity = await checkIntegrity(resolvedDir);
  if (!integrity.ok) {
    return {
      ok: true,
      report: {
        schemaVersion: GRADER_REPORT_SCHEMA_VERSION,
        slug: manifest.slug,
        title: manifest.title,
        difficulty: manifest.difficulty,
        stack,
        testRunner,
        ranAt: new Date(startMs).toISOString(),
        durationMs: Math.max(0, nowFn() - startMs),
        timeboxMinutes: manifest.timeboxMinutes,
        elapsedMinutes,
        integrity,
        baseline: null,
        tasks: [],
        score: { earned: 0, total: 100, percentage: 0 },
        passed: false,
      },
    };
  }

  async function executeSuite(params: {
    id: string;
    kind: SuiteKind;
    relPath: string;
    command: string;
    weight: number;
    allowGenericPass?: boolean;
  }): Promise<
    { ok: true; suite: SuiteResult } | { ok: false; message: string }
  > {
    const suiteStart = nowFn();
    const run = await composeClient.runOneShot(
      resolvedDir,
      DEFAULT_APP_SERVICE,
      params.command,
      timeoutMs,
    );
    if (!run.ok) return { ok: false, message: run.message };

    let parsed = adapter.parseOutput(run.stdout, run.stderr);
    if (
      params.allowGenericPass &&
      run.exitCode === 0 &&
      !run.timedOut &&
      parsed.total === 0
    ) {
      parsed = { passed: 1, failed: 0, skipped: 0, total: 1, failureNames: [] };
    }

    const { status, crashSnippet } = classifySuiteExecution({
      parsed,
      exitCode: run.exitCode,
      hostTimedOut: run.timedOut,
      stdout: run.stdout,
      stderr: run.stderr,
    });

    const earned = computeEarnedPoints(
      status,
      parsed.passed,
      parsed.total,
      params.weight,
    );

    return {
      ok: true,
      suite: {
        id: params.id,
        kind: params.kind,
        path: params.relPath,
        status,
        passed: parsed.passed,
        failed: parsed.failed,
        skipped: parsed.skipped,
        total: parsed.total,
        weight: params.weight,
        earned,
        exitCode: run.exitCode,
        durationMs: Math.max(0, nowFn() - suiteStart),
        failureNames: parsed.failureNames,
        crashSnippet,
      },
    };
  }

  const useStructuredNodeBaseline =
    testRunner === "node:test" &&
    (await hasRegularFile(path.join(resolvedDir, NODE_BASELINE_FILE)));
  const baselineCmd = useStructuredNodeBaseline
    ? adapter.buildTaskCommand(NODE_BASELINE_FILE, timeoutMs)
    : adapter.buildBaselineCommand(manifest.commands.testBaseline, timeoutMs);

  const baselineRun = await executeSuite({
    id: "baseline",
    kind: "baseline",
    relPath: useStructuredNodeBaseline
      ? NODE_BASELINE_FILE
      : manifest.commands.testBaseline,
    command: baselineCmd,
    weight: 0,
    allowGenericPass: !useStructuredNodeBaseline,
  });
  if (!baselineRun.ok) return baselineRun;

  const taskFiles = await discoverTaskSuites(resolvedDir, adapter);
  const weights = computeTaskWeights(taskFiles.length);
  const tasks: SuiteResult[] = [];

  for (let i = 0; i < taskFiles.length; i += 1) {
    const relPath = taskFiles[i]!;
    const weight = weights[i] ?? 0;
    const taskRun = await executeSuite({
      id: suiteIdFromPath(relPath),
      kind: "task",
      relPath,
      command: adapter.buildTaskCommand(relPath, timeoutMs),
      weight,
    });
    if (!taskRun.ok) return taskRun;
    tasks.push(taskRun.suite);
  }

  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  const earned = tasks.reduce((sum, t) => sum + t.earned, 0);
  const percentage =
    totalWeight > 0 ? Math.round((earned / totalWeight) * 100) : 0;
  const passed =
    integrity.ok &&
    baselineRun.suite.status === "pass" &&
    tasks.length > 0 &&
    tasks.every((t) => t.status === "pass");

  return {
    ok: true,
    report: {
      schemaVersion: GRADER_REPORT_SCHEMA_VERSION,
      slug: manifest.slug,
      title: manifest.title,
      difficulty: manifest.difficulty,
      stack,
      testRunner,
      ranAt: new Date(startMs).toISOString(),
      durationMs: Math.max(0, nowFn() - startMs),
      timeboxMinutes: manifest.timeboxMinutes,
      elapsedMinutes,
      integrity,
      baseline: baselineRun.suite,
      tasks,
      score: { earned, total: totalWeight, percentage },
      passed,
    },
  };
}
