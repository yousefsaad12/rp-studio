import { describe, expect, it } from "vitest";
import {
  classifyCommonFailure,
  isImageNotFoundResult,
  isPullCancelledResult,
  summarizeStderr,
  validateImageRefArg,
} from "../../src/docker/errors.js";
import type { CommandExecResult } from "../../src/docker/exec.js";

function makeExecResult(
  overrides: Partial<CommandExecResult> = {},
): CommandExecResult {
  return {
    exitCode: 0,
    signal: null,
    stderr: "",
    timedOut: false,
    ...overrides,
  };
}

describe("validateImageRefArg", () => {
  it("accepts standard OCI image references with tags, ports, and digests", () => {
    expect(
      validateImageRefArg(
        "ghcr.io/rp-studio/clinic-appointment-hardening:express-1.0.0",
      ),
    ).toBeNull();
    expect(
      validateImageRefArg(
        "localhost:5000/rp-studio/demo@sha256:abcdef0123456789",
      ),
    ).toBeNull();
  });

  it("rejects empty, leading-dash, whitespace, and control-char inputs safely", () => {
    expect(validateImageRefArg("")).not.toBeNull();
    expect(validateImageRefArg("--format={{.Id}}")).not.toBeNull();
    expect(validateImageRefArg("ghcr.io/rp-studio/demo --all")).not.toBeNull();

    const injected = validateImageRefArg("bad\x1b[31m\r\nref");
    expect(injected).not.toBeNull();
    expect(injected).not.toContain("\x1b");
    expect(injected).not.toContain("\r");
    expect(injected).toContain("\\u001b");
  });
});

describe("summarizeStderr", () => {
  it("returns undefined for blank or whitespace-only stderr", () => {
    expect(summarizeStderr("")).toBeUndefined();
    expect(summarizeStderr("   \r\n\t  ")).toBeUndefined();
  });

  it("strips ANSI escape sequences and control chars and keeps at most 2 lines", () => {
    const raw =
      "\x1b[31mError:\x1b[0m line one\r\n\n\x1b]0;spoof\x07line\ttwo\r\nline three";
    const summary = summarizeStderr(raw);
    expect(summary).toBe("Error: line one line two");
  });

  it("truncates overly long stderr summaries to 240 characters", () => {
    const summary = summarizeStderr("x".repeat(400));
    expect(summary).toBeDefined();
    expect(summary?.length).toBe(240);
    expect(summary?.endsWith("...")).toBe(true);
  });
});

describe("classifyCommonFailure", () => {
  it("maps ENOENT to docker-not-installed", () => {
    const failure = classifyCommonFailure(
      makeExecResult({ exitCode: null, errorCode: "ENOENT" }),
      "Docker daemon check",
      "daemon-unavailable",
    );
    expect(failure?.kind).toBe("docker-not-installed");
  });

  it("maps timedOut to timeout", () => {
    const failure = classifyCommonFailure(
      makeExecResult({ exitCode: null, timedOut: true }),
      "Docker daemon check",
      "daemon-unavailable",
    );
    expect(failure?.kind).toBe("timeout");
    expect(failure?.message).toContain("Docker daemon check");
  });

  it("maps non-ENOENT spawn errors (e.g. EACCES) using fallbackKind", () => {
    const failure = classifyCommonFailure(
      makeExecResult({
        exitCode: null,
        errorCode: "EACCES",
        errorMessage: "spawn docker EACCES",
      }),
      "Docker image pull",
      "pull-failed",
    );
    expect(failure?.kind).toBe("pull-failed");
    expect(failure?.message).toContain("EACCES");
  });

  it("returns null when the process exited normally without spawn errors", () => {
    expect(
      classifyCommonFailure(
        makeExecResult({ exitCode: 1 }),
        "Docker daemon check",
        "daemon-unavailable",
      ),
    ).toBeNull();
  });
});

describe("isImageNotFoundResult", () => {
  it("recognizes standard Docker missing-image messages", () => {
    expect(
      isImageNotFoundResult(
        makeExecResult({
          exitCode: 1,
          stderr: "Error: No such image: ghcr.io/rp-studio/demo:express-1.0.0",
        }),
      ),
    ).toBe(true);

    expect(
      isImageNotFoundResult(
        makeExecResult({
          exitCode: 1,
          stderr: "Error: No such object: demo:1.0.0",
        }),
      ),
    ).toBe(true);
  });

  it("never misclassifies daemon/socket/context errors containing 'not found' as missing image", () => {
    expect(
      isImageNotFoundResult(
        makeExecResult({
          exitCode: 1,
          stderr:
            "error during connect: open //./pipe/dockerDesktopLinuxEngine: file not found",
        }),
      ),
    ).toBe(false);

    expect(
      isImageNotFoundResult(
        makeExecResult({
          exitCode: 1,
          stderr: 'context "desktop-linux" not found',
        }),
      ),
    ).toBe(false);

    expect(
      isImageNotFoundResult(
        makeExecResult({
          exitCode: null,
          signal: "SIGKILL",
          stderr: "No such image",
        }),
      ),
    ).toBe(false);
  });
});

describe("isPullCancelledResult", () => {
  it("recognizes POSIX SIGINT, exit 130, and Windows CTRL_C_EXIT", () => {
    expect(
      isPullCancelledResult(makeExecResult({ exitCode: null, signal: "SIGINT" })),
    ).toBe(true);
    expect(isPullCancelledResult(makeExecResult({ exitCode: 130 }))).toBe(true);
    expect(
      isPullCancelledResult(makeExecResult({ exitCode: 0xc000013a })),
    ).toBe(true);
    expect(isPullCancelledResult(makeExecResult({ exitCode: 1 }))).toBe(false);
  });
});
