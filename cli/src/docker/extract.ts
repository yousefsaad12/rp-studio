import { spawn } from "node:child_process";
import { getErrnoCode, toErrorMessage } from "../lib/utils.js";
import {
  formatExitDetail,
  summarizeStderr,
  validateImageRefArg,
} from "./errors.js";
import {
  createStderrCollector,
  killChildWithGrace,
  resolveExecutable,
  type CommandExecResult,
} from "./exec.js";
import {
  extractTarStream,
  type ExtractLimits,
  type ExtractWorkspaceResult,
} from "./tar.js";

export type {
  ExtractFailureKind,
  ExtractLimits,
  ExtractWorkspaceFailure,
  ExtractWorkspaceResult,
  ExtractWorkspaceSuccess,
} from "./tar.js";

export const DEFAULT_EXTRACT_TIMEOUT_MS = 60_000;

export const WORKSPACE_EXTRACT_EXCLUDES: readonly string[] = [
  "node_modules",
  ".git",
  "dist",
  "build",
  "server/bin",
  "server/obj",
  "*.db",
  "*.db-wal",
  "*.db-shm",
  "*.db-journal",
  ".rp-studio",
];

export interface ExtractProcessOptions extends ExtractLimits {
  timeoutMs?: number;
}

const DOCKER_MISSING_MESSAGE =
  "Docker CLI was not found on PATH. Install Docker Desktop (or Docker Engine) and try again.";

export function buildDockerExtractArgs(imageRef: string): string[] {
  return [
    "run",
    "--rm",
    "--pull=never",
    "--network=none",
    "--read-only",
    "--entrypoint",
    "tar",
    imageRef,
    "-cf",
    "-",
    ...WORKSPACE_EXTRACT_EXCLUDES.map((pattern) => `--exclude=${pattern}`),
    "-C",
    "/app",
    ".",
  ];
}

function resolveExtractOutcome(
  extractResult: ExtractWorkspaceResult,
  childResult: CommandExecResult,
): ExtractWorkspaceResult {
  if (
    !extractResult.ok &&
    (extractResult.kind === "unsafe-archive" ||
      extractResult.kind === "limit-exceeded")
  ) {
    return extractResult;
  }

  if (childResult.errorCode === "ENOENT") {
    return {
      ok: false,
      kind: "docker-not-installed",
      message: DOCKER_MISSING_MESSAGE,
    };
  }

  if (childResult.timedOut) {
    return {
      ok: false,
      kind: "timeout",
      message:
        "Workspace extraction timed out. Check that Docker Desktop / Docker Engine is responsive and try again.",
    };
  }

  if (childResult.errorCode !== undefined) {
    const detail = childResult.errorMessage
      ? summarizeStderr(childResult.errorMessage)
      : undefined;
    return {
      ok: false,
      kind: "extract-failed",
      message: detail
        ? `Failed to execute Docker CLI (${childResult.errorCode}): ${detail}`
        : `Failed to execute Docker CLI (${childResult.errorCode}).`,
    };
  }

  if (childResult.exitCode !== 0) {
    const detail = summarizeStderr(childResult.stderr);
    const exitDetail = formatExitDetail(childResult);
    return {
      ok: false,
      kind: "extract-failed",
      ...(childResult.exitCode !== null
        ? { exitCode: childResult.exitCode }
        : {}),
      message: detail
        ? `Failed to extract workspace from image (${exitDetail}). Details: ${detail}`
        : `Failed to extract workspace from image (${exitDetail}).`,
    };
  }

  return extractResult;
}

export async function extractFromChildProcess(
  command: string,
  args: readonly string[],
  targetDir: string,
  options: ExtractProcessOptions = {},
): Promise<ExtractWorkspaceResult> {
  const executable = resolveExecutable(command);
  if (executable === null) {
    return {
      ok: false,
      kind: "docker-not-installed",
      message: DOCKER_MISSING_MESSAGE,
    };
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_EXTRACT_TIMEOUT_MS;
  const child = spawn(executable, [...args], {
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  const stderr = createStderrCollector();
  stderr.attach(child.stderr);

  let timedOut = false;
  let terminated = false;
  let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
  let cancelKillTimer: (() => void) | undefined;

  const terminateChild = (): void => {
    if (terminated) return;
    terminated = true;
    child.stdout.destroy();
    cancelKillTimer = killChildWithGrace(child);
  };

  child.stdout.on("error", () => {
    // Prevent unhandled stream errors when aborting extraction early.
  });

  if (timeoutMs > 0) {
    timeoutTimer = setTimeout(() => {
      timedOut = true;
      terminateChild();
    }, timeoutMs);
  }

  const childPromise = new Promise<CommandExecResult>((resolve) => {
    let settled = false;
    const finish = (outcome: CommandExecResult): void => {
      if (settled) return;
      settled = true;
      if (timeoutTimer !== undefined) clearTimeout(timeoutTimer);
      cancelKillTimer?.();
      resolve(outcome);
    };

    child.once("error", (error: unknown) => {
      finish({
        exitCode: null,
        signal: null,
        stderr: stderr.read(),
        timedOut,
        errorCode: getErrnoCode(error),
        errorMessage: toErrorMessage(error),
      });
    });

    child.once("close", (exitCode, signal) => {
      finish({
        exitCode,
        signal,
        stderr: stderr.read(),
        timedOut,
      });
    });
  });

  const extractPromise = extractTarStream(child.stdout, targetDir, {
    ...(options.maxEntries !== undefined
      ? { maxEntries: options.maxEntries }
      : {}),
    ...(options.maxBytes !== undefined ? { maxBytes: options.maxBytes } : {}),
  }).then((result) => {
    if (!result.ok) {
      terminateChild();
    }
    return result;
  });

  const [extractResult, childResult] = await Promise.all([
    extractPromise,
    childPromise,
  ]);

  return resolveExtractOutcome(extractResult, childResult);
}

export async function extractWorkspace(
  imageRef: string,
  targetDir: string,
  options: ExtractProcessOptions = {},
): Promise<ExtractWorkspaceResult> {
  const refError = validateImageRefArg(imageRef);
  if (refError !== null) {
    return {
      ok: false,
      kind: "invalid-image-ref",
      message: refError,
    };
  }

  return extractFromChildProcess(
    "docker",
    buildDockerExtractArgs(imageRef),
    targetDir,
    options,
  );
}
