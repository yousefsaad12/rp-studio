import type { Command } from "commander";
import { defaultDockerClient, type DockerClient } from "../docker/client.js";
import { defaultComposeClient, type ComposeClient } from "../docker/compose.js";
import { ensureComposeFile, ensureComposeReady } from "../docker/preflight.js";
import {
  DEFAULT_SUITE_TIMEOUT_MS,
  runGradingEngine,
  type GradingEngineDependencies,
} from "../grader/engine.js";
import { saveLastReport } from "../grader/report.js";
import type { GraderReport, SuiteResult } from "../grader/types.js";
import { createStageGuard, type StageGuard } from "../lib/stage.js";
import { formatManifestError, loadManifest } from "../workspace/manifest.js";

const MIN_SUITE_TIMEOUT_MS = 1_000;
const MAX_SUITE_TIMEOUT_MS = 300_000;

export interface TestCommandOptions {
  dir: string;
  timeoutMs?: number;
}

export interface TestCommandDependencies extends GradingEngineDependencies {
  dockerClient?: Pick<DockerClient, "checkDaemon">;
  composeClient?: Pick<ComposeClient, "checkCompose" | "runOneShot">;
  persistReport?: boolean;
}

export type TestFailureStage =
  | "manifest"
  | "compose-file"
  | "options"
  | "docker"
  | "grader";

export type TestCommandResult =
  | { ok: true; report: GraderReport; persistWarning?: string }
  | { ok: false; stage: TestFailureStage; message: string };

const testStage: StageGuard<TestFailureStage> = createStageGuard();

export function parseSuiteTimeoutOption(
  raw: string,
): { ok: true; timeoutMs: number } | { ok: false; message: string } {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return {
      ok: false,
      message: `Invalid --timeout value '${raw}': must be an integer in milliseconds (${MIN_SUITE_TIMEOUT_MS}–${MAX_SUITE_TIMEOUT_MS}).`,
    };
  }
  const value = Number(trimmed);
  if (
    !Number.isSafeInteger(value) ||
    value < MIN_SUITE_TIMEOUT_MS ||
    value > MAX_SUITE_TIMEOUT_MS
  ) {
    return {
      ok: false,
      message: `Invalid --timeout value '${raw}': must be between ${MIN_SUITE_TIMEOUT_MS} and ${MAX_SUITE_TIMEOUT_MS} ms.`,
    };
  }
  return { ok: true, timeoutMs: value };
}

export async function runTest(
  options: TestCommandOptions,
  deps: TestCommandDependencies = {},
): Promise<TestCommandResult> {
  const dockerClient = deps.dockerClient ?? defaultDockerClient;
  const composeClient = deps.composeClient ?? defaultComposeClient;

  try {
    const loaded = await loadManifest(options.dir);
    if (!loaded.ok) testStage.fail("manifest", formatManifestError(loaded));

    const { dir, manifest } = loaded;
    testStage.assertOk(await ensureComposeFile(dir), "compose-file");
    testStage.assertOk(
      await ensureComposeReady(dockerClient, composeClient),
      "docker",
    );

    const graded = await runGradingEngine(
      {
        dir,
        manifest,
        ...(options.timeoutMs !== undefined
          ? { timeoutMs: options.timeoutMs }
          : {}),
      },
      {
        composeClient,
        ...(deps.verifyIntegrity !== undefined
          ? { verifyIntegrity: deps.verifyIntegrity }
          : {}),
        ...(deps.nowFn !== undefined ? { nowFn: deps.nowFn } : {}),
      },
    );
    testStage.assertOk(graded, "grader");

    let persistWarning: string | undefined;
    if (deps.persistReport !== false) {
      const saved = await saveLastReport(dir, graded.report);
      if (!saved.ok) {
        persistWarning = saved.message;
      }
    }

    return {
      ok: true,
      report: graded.report,
      ...(persistWarning !== undefined ? { persistWarning } : {}),
    };
  } catch (error: unknown) {
    if (testStage.isStageError(error)) {
      return { ok: false, stage: error.stage, message: error.message };
    }
    throw error;
  }
}

function formatSuiteLine(suite: SuiteResult): string[] {
  const badge = `[${suite.status.toUpperCase()}]`;
  const counts = `${suite.passed}/${suite.total} passed`;
  const score =
    suite.kind === "task" ? ` (${suite.earned}/${suite.weight} pts)` : "";
  const lines = [`  ${badge.padEnd(9)} ${suite.id}: ${counts}${score}`];

  for (const name of suite.failureNames.slice(0, 5)) {
    lines.push(`            - ${name}`);
  }
  for (const line of suite.crashSnippet.slice(0, 5)) {
    lines.push(`            | ${line}`);
  }
  return lines;
}

export function formatTestReport(report: GraderReport): string {
  const lines: string[] = [
    `Grading: ${report.title}`,
    `  Stack:     ${report.stack} (${report.testRunner})`,
    `  Integrity: ${report.integrity.ok ? `VERIFIED (${report.integrity.checkedFiles} files)` : report.integrity.status.toUpperCase()}`,
  ];

  if (!report.integrity.ok) {
    lines.push("", report.integrity.message);
    return lines.join("\n");
  }

  lines.push("");
  if (report.baseline) {
    lines.push("Baseline:", ...formatSuiteLine(report.baseline));
  }

  lines.push("", "Tasks:");
  if (report.tasks.length === 0) {
    lines.push("  (no sealed task suites found in .grader/)");
  } else {
    for (const task of report.tasks) {
      lines.push(...formatSuiteLine(task));
    }
  }

  lines.push(
    "",
    `Score: ${report.score.earned} / ${report.score.total} (${report.score.percentage}%) — ${report.passed ? "PASSED" : "INCOMPLETE"}`,
  );

  return lines.join("\n");
}

interface RawTestFlags {
  json: boolean;
  timeout?: string;
}

export function registerTestCommand(program: Command): void {
  program
    .command("test")
    .description(
      "Verify sealed test integrity and run baseline + task grading suites inside Docker",
    )
    .argument("[dir]", "Path to a pulled scenario directory", ".")
    .option("--json", "Print structured GraderReport as JSON", false)
    .option(
      "--timeout <ms>",
      `Per-suite timeout in milliseconds (default: ${DEFAULT_SUITE_TIMEOUT_MS})`,
    )
    .action(async (dir: string, flags: RawTestFlags) => {
      let timeoutMs: number | undefined;
      if (flags.timeout !== undefined) {
        const parsed = parseSuiteTimeoutOption(flags.timeout);
        if (!parsed.ok) {
          console.error(parsed.message);
          process.exitCode = 1;
          return;
        }
        timeoutMs = parsed.timeoutMs;
      }

      const result = await runTest({
        dir,
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      });
      if (!result.ok) {
        console.error(result.message);
        process.exitCode = 1;
        return;
      }

      if (result.persistWarning) {
        console.error(`Warning: ${result.persistWarning}`);
      }

      if (flags.json) {
        console.log(JSON.stringify(result.report, null, 2));
      } else {
        console.log(formatTestReport(result.report));
      }

      if (!result.report.passed) {
        process.exitCode = 1;
      }
    });
}
