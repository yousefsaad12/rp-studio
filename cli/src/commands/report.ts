import type { Command } from "commander";
import {
  evaluateAttemptRating,
  type AttemptEvaluation,
} from "../grader/rating.js";
import {
  loadLastReport,
  type LoadReportFailureKind,
} from "../grader/report.js";
import type { GraderReport, SuiteResult } from "../grader/types.js";

export interface ReportCommandOptions {
  dir: string;
}

export type ReportCommandResult =
  | {
      ok: true;
      report: GraderReport;
      evaluation: AttemptEvaluation;
      reportPath: string;
    }
  | { ok: false; kind: LoadReportFailureKind; message: string };

export async function runReport(
  options: ReportCommandOptions,
): Promise<ReportCommandResult> {
  const loaded = await loadLastReport(options.dir);
  if (!loaded.ok) return loaded;

  return {
    ok: true,
    report: loaded.report,
    evaluation: evaluateAttemptRating(loaded.report),
    reportPath: loaded.reportPath,
  };
}

function formatDuration(ms: number): string {
  return ms < 1_000 ? `${ms}ms` : `${(ms / 1_000).toFixed(1)}s`;
}

function formatElapsedLine(report: GraderReport): string {
  if (report.elapsedMinutes === undefined || report.elapsedMinutes === null) {
    return report.timeboxMinutes !== undefined
      ? `N/A (timebox: ${report.timeboxMinutes} min)`
      : "N/A";
  }
  return report.timeboxMinutes !== undefined
    ? `${report.elapsedMinutes.toFixed(1)} min / ${report.timeboxMinutes} min`
    : `${report.elapsedMinutes.toFixed(1)} min`;
}

function formatRow(cols: readonly string[], widths: readonly number[]): string {
  return cols
    .map((col, i) => col.padEnd(widths[i] ?? col.length))
    .join("  ");
}

function collectSuiteRows(report: GraderReport): SuiteResult[] {
  return [...(report.baseline ? [report.baseline] : []), ...report.tasks];
}

export function formatScorecardTable(
  report: GraderReport,
  evaluation: AttemptEvaluation = evaluateAttemptRating(report),
): string {
  const difficultyText = report.difficulty
    ? `${report.difficulty} (${evaluation.baseRating} base)`
    : `N/A (${evaluation.baseRating} base)`;

  const lines: string[] = [
    `Scorecard: ${report.title}`,
    `  Slug:        ${report.slug}`,
    `  Difficulty:  ${difficultyText}`,
    `  Stack:       ${report.stack} (${report.testRunner})`,
    `  Ran At:      ${report.ranAt}`,
    `  Elapsed:     ${formatElapsedLine(report)}`,
    `  Integrity:   ${report.integrity.ok ? `VERIFIED (${report.integrity.checkedFiles} files)` : report.integrity.status.toUpperCase()}`,
  ];

  if (!report.integrity.ok) {
    lines.push(
      "",
      report.integrity.message,
      "",
      `Grade:       ${evaluation.grade} (${evaluation.label})`,
      `Performance: ${evaluation.performanceRating} (${evaluation.rank})`,
    );
    return lines.join("\n");
  }

  const suites = collectSuiteRows(report);
  if (suites.length > 0) {
    const headers = ["Suite", "Status", "Tests", "Score", "Time"];
    const rows = suites.map((s) => [
      s.id,
      s.status.toUpperCase(),
      `${s.passed}/${s.total}`,
      s.kind === "task" ? `${s.earned}/${s.weight}` : "-",
      formatDuration(s.durationMs),
    ]);

    const widths = headers.map((h, i) =>
      Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)),
    );

    lines.push(
      "",
      `  ${formatRow(headers, widths)}`,
      `  ${widths.map((w) => "-".repeat(w)).join("  ")}`,
      ...rows.map((r) => `  ${formatRow(r, widths)}`),
    );

    for (const suite of suites) {
      if (suite.failureNames.length > 0) {
        lines.push("", `  Failures in ${suite.id}:`);
        for (const name of suite.failureNames.slice(0, 5)) {
          lines.push(`    - ${name}`);
        }
      }
      if (suite.crashSnippet.length > 0) {
        lines.push("", `  Output from ${suite.id} (${suite.status}):`);
        for (const line of suite.crashSnippet.slice(0, 5)) {
          lines.push(`    | ${line}`);
        }
      }
    }
  }

  lines.push(
    "",
    `Score:       ${report.score.earned} / ${report.score.total} (${report.score.percentage}%) — ${report.passed ? "PASSED" : "INCOMPLETE"}`,
    `Grade:       ${evaluation.grade} (${evaluation.label})`,
    `Performance: ${evaluation.performanceRating} (${evaluation.rank})  [local estimate — account rating updates in API]`,
  );

  return lines.join("\n");
}

interface RawReportFlags {
  json: boolean;
}

export function registerReportCommand(program: Command): void {
  program
    .command("report")
    .description(
      "Display the scorecard, grade, and rating from the most recent 'rps test' run",
    )
    .argument("[dir]", "Path to a pulled scenario directory", ".")
    .option("--json", "Print the persisted GraderReport + evaluation as JSON", false)
    .action(async (dir: string, flags: RawReportFlags) => {
      const result = await runReport({ dir });
      if (!result.ok) {
        console.error(result.message);
        process.exitCode = 1;
        return;
      }

      if (flags.json) {
        console.log(
          JSON.stringify(
            { ...result.report, evaluation: result.evaluation },
            null,
            2,
          ),
        );
        return;
      }

      console.log(formatScorecardTable(result.report, result.evaluation));
    });
}

