import { describe, expect, it } from "vitest";
import {
  classifySuiteExecution,
  parseDotnetOutput,
  parseGoJsonOutput,
  parseJestJsonOutput,
  parseTapOutput,
} from "../../src/grader/parsers.js";
import {
  assertSafeSuiteTarget,
  getTestRunnerAdapter,
} from "../../src/grader/runners.js";

describe("assertSafeSuiteTarget & getTestRunnerAdapter", () => {
  it("builds timeout-wrapped commands for all 5 supported test runners", () => {
    expect(
      getTestRunnerAdapter("node:test").buildTaskCommand(
        ".grader/task-1.test.mjs",
        15_000,
      ),
    ).toBe(
      "timeout -k 2 15 node --no-warnings=ExperimentalWarning --test --test-reporter=tap .grader/task-1.test.mjs",
    );

    expect(
      getTestRunnerAdapter("jest").buildTaskCommand(
        ".grader/task-1.spec.ts",
        20_000,
      ),
    ).toContain("npx --no-install jest --json --runInBand .grader/task-1.spec.ts");

    expect(
      getTestRunnerAdapter("vitest").buildTaskCommand(
        ".grader/task-1.test.ts",
        20_000,
      ),
    ).toContain("npx --no-install vitest run --reporter=json .grader/task-1.test.ts");

    expect(
      getTestRunnerAdapter("dotnet-test").buildTaskCommand(
        ".grader/Task1Tests.cs",
        30_000,
      ),
    ).toContain("dotnet test --nologo --verbosity normal --filter FullyQualifiedName~Task1Tests");

    expect(
      getTestRunnerAdapter("go-test").buildTaskCommand(
        ".grader/task_1_test.go",
        30_000,
      ),
    ).toContain("go test -v -json ./.grader");
  });

  it("rejects shell-injected or traversal suite targets", () => {
    for (const bad of [
      "",
      "-rf",
      "../evil.mjs",
      ".grader/task-1.mjs; whoami",
      ".grader/$(id).mjs",
    ]) {
      expect(() => assertSafeSuiteTarget(bad)).toThrow();
    }
  });
});

describe("multi-runner output parsers", () => {
  it("parses node:test TAP output and ignores parent subtestsFailed wrappers", () => {
    const tap = [
      "TAP version 13",
      "    ok 1 - allows valid booking",
      "    not ok 2 - prevents double booking",
      "      ---",
      "      failureType: 'testCodeFailure'",
      "      ...",
      "not ok 1 - Task 1 Suite",
      "  ---",
      "  failureType: 'subtestsFailed'",
      "  ...",
      "# tests 2",
      "# pass 1",
      "# fail 1",
      "# skipped 0",
    ].join("\n");

    expect(parseTapOutput(tap, "")).toEqual({
      passed: 1,
      failed: 1,
      skipped: 0,
      total: 2,
      failureNames: ["prevents double booking"],
      crashedHint: false,
    });
  });

  it("parses Jest & Vitest JSON output even when app logs precede JSON", () => {
    const stdout = [
      "[server] booting on ephemeral port...",
      JSON.stringify({
        numTotalTests: 3,
        numPassedTests: 2,
        numFailedTests: 1,
        numPendingTests: 0,
        testResults: [
          {
            assertionResults: [
              { status: "passed", fullName: "health returns 200" },
              { status: "failed", fullName: "blocks concurrent oversell" },
            ],
          },
        ],
      }),
    ].join("\n");

    expect(parseJestJsonOutput(stdout, "")).toEqual({
      passed: 2,
      failed: 1,
      skipped: 0,
      total: 3,
      failureNames: ["blocks concurrent oversell"],
    });
  });

  it("parses dotnet test output counts and failed test names", () => {
    const output = [
      "  Passed Task1Tests.AllowsValidBooking [12 ms]",
      "  Failed Task1Tests.PreventsDoubleBooking [45 ms]",
      "Failed!  - Failed:     1, Passed:     2, Skipped:     0, Total:     3, Duration: 80 ms",
    ].join("\n");

    expect(parseDotnetOutput(output, "")).toEqual({
      passed: 2,
      failed: 1,
      skipped: 0,
      total: 3,
      failureNames: ["Task1Tests.PreventsDoubleBooking"],
    });
  });

  it("parses go test -json NDJSON leaf events", () => {
    const ndjson = [
      JSON.stringify({ Action: "run", Test: "TestBooking" }),
      JSON.stringify({ Action: "pass", Test: "TestBooking" }),
      JSON.stringify({ Action: "fail", Test: "TestDoubleBooking" }),
      JSON.stringify({ Action: "skip", Test: "TestSlow" }),
      JSON.stringify({ Action: "fail", Package: "app/grader" }),
    ].join("\n");

    expect(parseGoJsonOutput(ndjson, "")).toEqual({
      passed: 1,
      failed: 1,
      skipped: 1,
      total: 3,
      failureNames: ["TestDoubleBooking"],
    });
  });
});

describe("classifySuiteExecution", () => {
  it("classifies pass, fail, crash, and timeout (both host timeout and Linux exit 124)", () => {
    expect(
      classifySuiteExecution({
        parsed: { passed: 3, failed: 0, skipped: 0, total: 3, failureNames: [] },
        exitCode: 0,
        hostTimedOut: false,
        stdout: "",
        stderr: "",
      }),
    ).toEqual({ status: "pass", crashSnippet: [] });

    expect(
      classifySuiteExecution({
        parsed: {
          passed: 2,
          failed: 1,
          skipped: 0,
          total: 3,
          failureNames: ["broken case"],
        },
        exitCode: 1,
        hostTimedOut: false,
        stdout: "",
        stderr: "",
      }),
    ).toEqual({ status: "fail", crashSnippet: [] });

    const crashed = classifySuiteExecution({
      parsed: { passed: 0, failed: 0, skipped: 0, total: 0, failureNames: [] },
      exitCode: 1,
      hostTimedOut: false,
      stdout: "",
      stderr: "\x1b[31mSyntaxError: Unexpected token\x1b[0m\n  at app.js:12",
    });
    expect(crashed.status).toBe("crash");
    expect(crashed.crashSnippet).toEqual([
      "SyntaxError: Unexpected token",
      "  at app.js:12",
    ]);

    const linuxTimeout = classifySuiteExecution({
      parsed: { passed: 0, failed: 0, skipped: 0, total: 0, failureNames: [] },
      exitCode: 124,
      hostTimedOut: false,
      stdout: "infinite loop...",
      stderr: "",
    });
    expect(linuxTimeout.status).toBe("timeout");
    expect(linuxTimeout.crashSnippet).toEqual(["infinite loop..."]);
  });
});
