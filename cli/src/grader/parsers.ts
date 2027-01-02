import { stripAnsiAndControlChars } from "../docker/errors.js";
import type { ParsedRunnerOutput, SuiteStatus } from "./types.js";

const LINUX_TIMEOUT_EXIT_CODE = 124;
const MAX_CRASH_SNIPPET_LINES = 10;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseTapOutput(
  stdout: string,
  stderr: string,
): ParsedRunnerOutput {
  const output = `${stdout}\n${stderr}`;
  const passed = Number(output.match(/# pass\s+(\d+)/)?.[1] ?? 0);
  const failed = Number(output.match(/# fail\s+(\d+)/)?.[1] ?? 0);
  const skipped = Number(output.match(/# skipped\s+(\d+)/)?.[1] ?? 0);
  const cancelled = Number(output.match(/# cancelled\s+(\d+)/)?.[1] ?? 0);
  const todo = Number(output.match(/# todo\s+(\d+)/)?.[1] ?? 0);
  const counted = passed + failed + skipped + cancelled + todo;
  const total = Math.max(Number(output.match(/# tests\s+(\d+)/)?.[1] ?? 0), counted);

  const lines = output.split(/\r?\n/);
  const failureNames: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const match = (lines[i] ?? "").trim().match(/^not ok \d+\s*-\s*(.+)$/);
    if (!match) continue;

    let isSubtestContainer = false;
    if ((lines[i + 1] ?? "").trim() === "---") {
      for (let j = i + 2; j < Math.min(lines.length, i + 60); j += 1) {
        const yLine = (lines[j] ?? "").trim();
        if (yLine === "...") break;
        if (/^failureType:\s*['"]?subtestsFailed['"]?$/.test(yLine)) {
          isSubtestContainer = true;
          break;
        }
      }
    }
    if (!isSubtestContainer && match[1]) {
      failureNames.push(match[1].trim());
    }
  }

  const crashedHint =
    /^\s*failureType:\s*['"]?testCodeFailure['"]?\s*$/m.test(output) &&
    /^\s*exitCode:\s*[1-9]\d*\s*$/m.test(output);

  return { passed, failed, skipped, total, failureNames, crashedHint };
}

function extractJsonObject(raw: string): unknown | null {
  const firstBrace = raw.indexOf("{");
  const lastBrace = raw.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace <= firstBrace) return null;
  try {
    return JSON.parse(raw.slice(firstBrace, lastBrace + 1));
  } catch {
    return null;
  }
}

export function parseJestJsonOutput(
  stdout: string,
  stderr: string,
): ParsedRunnerOutput {
  const parsed = extractJsonObject(stdout) ?? extractJsonObject(stderr);
  if (!isPlainRecord(parsed)) {
    return { passed: 0, failed: 0, skipped: 0, total: 0, failureNames: [] };
  }

  const passed =
    typeof parsed.numPassedTests === "number" ? parsed.numPassedTests : 0;
  const failed =
    typeof parsed.numFailedTests === "number" ? parsed.numFailedTests : 0;
  const skipped =
    typeof parsed.numPendingTests === "number" ? parsed.numPendingTests : 0;
  const total =
    typeof parsed.numTotalTests === "number"
      ? parsed.numTotalTests
      : passed + failed + skipped;

  const failureNames: string[] = [];
  if (Array.isArray(parsed.testResults)) {
    for (const suite of parsed.testResults) {
      if (!isPlainRecord(suite) || !Array.isArray(suite.assertionResults)) {
        continue;
      }
      for (const assertion of suite.assertionResults) {
        if (!isPlainRecord(assertion) || assertion.status !== "failed") {
          continue;
        }
        const name =
          typeof assertion.fullName === "string"
            ? assertion.fullName
            : typeof assertion.title === "string"
              ? assertion.title
              : undefined;
        if (name) failureNames.push(name);
      }
    }
  }

  return { passed, failed, skipped, total, failureNames };
}

export function parseDotnetOutput(
  stdout: string,
  stderr: string,
): ParsedRunnerOutput {
  const output = `${stdout}\n${stderr}`;
  const summary = output.match(
    /Failed:\s*(\d+),\s*Passed:\s*(\d+),\s*Skipped:\s*(\d+),\s*Total:\s*(\d+)/i,
  );
  const failed = Number(summary?.[1] ?? 0);
  const passed = Number(summary?.[2] ?? 0);
  const skipped = Number(summary?.[3] ?? 0);
  const total = Number(summary?.[4] ?? passed + failed + skipped);

  const failureNames: string[] = [];
  for (const line of output.split(/\r?\n/)) {
    const match = line.trim().match(/^Failed\s+([^\s\[]+)/);
    if (match?.[1]) {
      failureNames.push(match[1]);
    }
  }

  return { passed, failed, skipped, total, failureNames };
}

export function parseGoJsonOutput(
  stdout: string,
  _stderr: string,
): ParsedRunnerOutput {
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  const failureNames: string[] = [];

  for (const rawLine of stdout.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed.startsWith("{")) continue;
    let event: unknown;
    try {
      event = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!isPlainRecord(event) || typeof event.Test !== "string" || !event.Test) {
      continue;
    }

    if (event.Action === "pass") passed += 1;
    else if (event.Action === "fail") {
      failed += 1;
      failureNames.push(event.Test);
    } else if (event.Action === "skip") skipped += 1;
  }

  return {
    passed,
    failed,
    skipped,
    total: passed + failed + skipped,
    failureNames,
  };
}

export function classifySuiteExecution(input: {
  parsed: ParsedRunnerOutput;
  exitCode: number | null;
  hostTimedOut: boolean;
  stdout: string;
  stderr: string;
}): { status: SuiteStatus; crashSnippet: string[] } {
  const timedOut = input.hostTimedOut || input.exitCode === LINUX_TIMEOUT_EXIT_CODE;

  let status: SuiteStatus;
  if (timedOut) {
    status = "timeout";
  } else if (
    input.exitCode === 0 &&
    input.parsed.failed === 0 &&
    input.parsed.total > 0 &&
    !input.parsed.crashedHint
  ) {
    status = "pass";
  } else if (input.parsed.failed > 0 && !input.parsed.crashedHint) {
    status = "fail";
  } else {
    status = "crash";
  }

  if (status !== "crash" && status !== "timeout") {
    return { status, crashSnippet: [] };
  }

  const raw = input.stderr.trim() || input.stdout.trim();
  const crashSnippet = stripAnsiAndControlChars(raw)
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0)
    .slice(0, MAX_CRASH_SNIPPET_LINES);

  return { status, crashSnippet };
}
