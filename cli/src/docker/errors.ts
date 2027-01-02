import type { CommandExecResult } from "./exec.js";

export type DockerClientFailureKind =
  | "invalid-image-ref"
  | "docker-not-installed"
  | "daemon-unavailable"
  | "timeout"
  | "cancelled"
  | "pull-failed";

export interface DockerClientSuccess {
  ok: true;
}

export interface DockerClientFailure {
  ok: false;
  kind: DockerClientFailureKind;
  exitCode?: number;
  message: string;
}

export type DockerClientResult = DockerClientSuccess | DockerClientFailure;

export type ImageExistsResult =
  | { ok: true; exists: boolean }
  | DockerClientFailure;

const MAX_STDERR_SUMMARY_LINES = 2;
const MAX_STDERR_SUMMARY_CHARS = 240;
const WINDOWS_CTRL_C_EXIT_CODE = 0xc000013a;

const UNSAFE_IMAGE_REF_CHARS = /[\s\x00-\x1f\x7f]/;
const ANSI_ESCAPE_PATTERN =
  /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g;
const UNSAFE_CONTROL_CHARS_PATTERN = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

const DAEMON_CONNECTION_ERROR_PATTERN =
  /cannot connect|error during connect|is the docker daemon running|permission denied|access is denied|docker\.sock|pipe\/|context\s+"[^"]+"\s+not found/i;
const IMAGE_NOT_FOUND_PATTERN =
  /no such (image|object)|not found|image not known/i;

export function validateImageRefArg(imageRef: string): string | null {
  if (
    !imageRef ||
    imageRef.startsWith("-") ||
    UNSAFE_IMAGE_REF_CHARS.test(imageRef)
  ) {
    return `Refusing unsafe Docker image reference ${JSON.stringify(imageRef)}.`;
  }
  return null;
}

export function stripAnsiAndControlChars(text: string): string {
  return text
    .replace(ANSI_ESCAPE_PATTERN, "")
    .replace(UNSAFE_CONTROL_CHARS_PATTERN, "");
}

export function summarizeStderr(stderr: string): string | undefined {
  const sanitized = stripAnsiAndControlChars(stderr);

  const lines = sanitized
    .split(/\r?\n/)
    .map((line) => line.replace(/\t/g, " ").trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) {
    return undefined;
  }

  const combined = lines.slice(0, MAX_STDERR_SUMMARY_LINES).join(" ");
  if (combined.length <= MAX_STDERR_SUMMARY_CHARS) {
    return combined;
  }

  return `${combined.slice(0, MAX_STDERR_SUMMARY_CHARS - 3)}...`;
}

export function formatExitDetail(result: CommandExecResult): string {
  if (result.signal !== null) {
    return `terminated by signal ${result.signal}`;
  }
  if (result.exitCode !== null) {
    return `exited with code ${result.exitCode}`;
  }
  return "exited unexpectedly";
}

export function classifyCommonFailure<K extends string>(
  result: CommandExecResult,
  actionLabel: string,
  fallbackKind: K,
): {
  ok: false;
  kind: "docker-not-installed" | "timeout" | K;
  message: string;
} | null {
  if (result.errorCode === "ENOENT") {
    return {
      ok: false,
      kind: "docker-not-installed",
      message:
        "Docker CLI was not found on PATH. Install Docker Desktop (or Docker Engine) and try again.",
    };
  }

  if (result.timedOut) {
    return {
      ok: false,
      kind: "timeout",
      message: `${actionLabel} timed out. Check that Docker Desktop / Docker Engine is responsive and try again.`,
    };
  }

  if (result.errorCode !== undefined) {
    const detail = result.errorMessage
      ? summarizeStderr(result.errorMessage)
      : undefined;
    return {
      ok: false,
      kind: fallbackKind,
      message: detail
        ? `Failed to execute Docker CLI (${result.errorCode}): ${detail}`
        : `Failed to execute Docker CLI (${result.errorCode}).`,
    };
  }

  return null;
}

export function isImageNotFoundResult(result: CommandExecResult): boolean {
  return (
    result.signal === null &&
    !DAEMON_CONNECTION_ERROR_PATTERN.test(result.stderr) &&
    IMAGE_NOT_FOUND_PATTERN.test(result.stderr)
  );
}

export function isInterruptedResult(result: CommandExecResult): boolean {
  return (
    result.signal === "SIGINT" ||
    result.exitCode === 130 ||
    result.exitCode === WINDOWS_CTRL_C_EXIT_CODE
  );
}

export const isPullCancelledResult = isInterruptedResult;
