import path from "node:path";
import {
  parseDotnetOutput,
  parseGoJsonOutput,
  parseJestJsonOutput,
  parseTapOutput,
} from "./parsers.js";
import type { GraderTestRunner, ParsedRunnerOutput } from "./types.js";

const SAFE_SUITE_TARGET_PATTERN = /^[a-zA-Z0-9._/-]+$/;
const NODE_TASK_FILE_PATTERN = /^task-.*\.(?:test|spec)\.(?:mjs|cjs|js|ts)$/i;
const DOTNET_TASK_FILE_PATTERN = /^Task.*Tests\.cs$/i;
const GO_TASK_FILE_PATTERN = /^task_.*_test\.go$/i;

export interface TestRunnerAdapter {
  readonly runner: GraderTestRunner;
  isTaskSuiteFile(filename: string): boolean;
  buildTaskCommand(relPath: string, timeoutMs: number): string;
  buildBaselineCommand(fallbackCommand: string, timeoutMs: number): string;
  parseOutput(stdout: string, stderr: string): ParsedRunnerOutput;
}

export function assertSafeSuiteTarget(target: string): string {
  if (
    !target ||
    target.startsWith("-") ||
    target.includes("..") ||
    !SAFE_SUITE_TARGET_PATTERN.test(target)
  ) {
    throw new Error(
      `Refusing unsafe grading suite path ${JSON.stringify(target)}.`,
    );
  }
  return target;
}

export function wrapWithTimeout(command: string, timeoutMs: number): string {
  const seconds = Math.max(1, Math.ceil(timeoutMs / 1_000));
  return `timeout -k 2 ${seconds} ${command}`;
}

function goPackageFromFile(relPath: string): string {
  const dir = path.posix.dirname(relPath);
  return dir === "." ? "./..." : `./${dir}`;
}

function dotnetFilterFromFile(relPath: string): string {
  return path.posix.basename(relPath, ".cs");
}

const RUNNER_ADAPTERS: Record<GraderTestRunner, TestRunnerAdapter> = {
  "node:test": {
    runner: "node:test",
    isTaskSuiteFile: (name) => NODE_TASK_FILE_PATTERN.test(name),
    buildTaskCommand: (relPath, timeoutMs) =>
      wrapWithTimeout(
        `node --no-warnings=ExperimentalWarning --test --test-reporter=tap ${assertSafeSuiteTarget(relPath)}`,
        timeoutMs,
      ),
    buildBaselineCommand: (cmd, timeoutMs) => wrapWithTimeout(cmd, timeoutMs),
    parseOutput: parseTapOutput,
  },

  jest: {
    runner: "jest",
    isTaskSuiteFile: (name) => NODE_TASK_FILE_PATTERN.test(name),
    buildTaskCommand: (relPath, timeoutMs) =>
      wrapWithTimeout(
        `npx --no-install jest --json --runInBand ${assertSafeSuiteTarget(relPath)}`,
        timeoutMs,
      ),
    buildBaselineCommand: (cmd, timeoutMs) => wrapWithTimeout(cmd, timeoutMs),
    parseOutput: parseJestJsonOutput,
  },

  vitest: {
    runner: "vitest",
    isTaskSuiteFile: (name) => NODE_TASK_FILE_PATTERN.test(name),
    buildTaskCommand: (relPath, timeoutMs) =>
      wrapWithTimeout(
        `npx --no-install vitest run --reporter=json ${assertSafeSuiteTarget(relPath)}`,
        timeoutMs,
      ),
    buildBaselineCommand: (cmd, timeoutMs) => wrapWithTimeout(cmd, timeoutMs),
    parseOutput: parseJestJsonOutput,
  },

  "dotnet-test": {
    runner: "dotnet-test",
    isTaskSuiteFile: (name) => DOTNET_TASK_FILE_PATTERN.test(name),
    buildTaskCommand: (relPath, timeoutMs) =>
      wrapWithTimeout(
        `dotnet test --nologo --verbosity normal --filter FullyQualifiedName~${assertSafeSuiteTarget(dotnetFilterFromFile(relPath))}`,
        timeoutMs,
      ),
    buildBaselineCommand: (cmd, timeoutMs) => wrapWithTimeout(cmd, timeoutMs),
    parseOutput: parseDotnetOutput,
  },

  "go-test": {
    runner: "go-test",
    isTaskSuiteFile: (name) => GO_TASK_FILE_PATTERN.test(name),
    buildTaskCommand: (relPath, timeoutMs) =>
      wrapWithTimeout(
        `go test -v -json ${assertSafeSuiteTarget(goPackageFromFile(relPath))}`,
        timeoutMs,
      ),
    buildBaselineCommand: (cmd, timeoutMs) => wrapWithTimeout(cmd, timeoutMs),
    parseOutput: parseGoJsonOutput,
  },
};

export function getTestRunnerAdapter(
  runner: GraderTestRunner,
): TestRunnerAdapter {
  return RUNNER_ADAPTERS[runner];
}
