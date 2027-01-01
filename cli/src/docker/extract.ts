import { spawn } from "node:child_process";
import {
  formatExitDetail,
  summarizeStderr,
  validateImageRefArg,
} from "./errors.js";
import {
  getErrnoCode,
  MAX_CAPTURED_STDERR_BYTES,
  resolveExecutable,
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
const SIGKILL_GRACE_MS = 2_000;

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

interface ProcessOutcome {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stderr: string;
  timedOut: boolean;
  errorCode?: string;
  errorMessage?: string;
}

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
      message:
        "Docker CLI was not found on PATH. Install Docker Desktop (or Docker Engine) and try again.",
    };
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_EXTRACT_TIMEOUT_MS;
  const child = spawn(executable, [...args], {
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  let timedOut = false;
  let terminated = false;
  let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
  let killTimer: ReturnType<typeof setTimeout> | undefined;

  const stderrChunks: Buffer[] = [];
  let stderrBytes = 0;

  const terminateChild = (): void => {
    if (terminated) return;
    terminated = true;
    child.stdout.destroy();
    child.kill("SIGTERM");
    killTimer = setTimeout(() => {
      child.kill("SIGKILL");
    }, SIGKILL_GRACE_MS);
    killTimer.unref();
  };

  child.stdout.on("error", () => {
    // Prevent unhandled stream errors when aborting extraction early.
  });

  child.stderr.on("data", (chunk: Buffer) => {
    if (stderrBytes >= MAX_CAPTURED_STDERR_BYTES) {
      return;
    }
    const remaining = MAX_CAPTURED_STDERR_BYTES - stderrBytes;
    const slice =
      chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
    stderrChunks.push(slice);
    stderrBytes += slice.length;
  });

  if (timeoutMs > 0) {
    timeoutTimer = setTimeout(() => {
      timedOut = true;
      terminateChild();
    }, timeoutMs);
  }

  const childPromise = new Promise<ProcessOutcome>((resolve) => {
    let settled = false;
    const finish = (outcome: ProcessOutcome): void => {
      if (settled) return;
      settled = true;
      if (timeoutTimer !== undefined) clearTimeout(timeoutTimer);
      if (killTimer !== undefined) clearTimeout(killTimer);
      resolve(outcome);
    };

    const collectStderr = (): string =>
      Buffer.concat(stderrChunks).toString("utf8").trim();

    child.once("error", (error: unknown) => {
      finish({
        exitCode: null,
        signal: null,
        stderr: collectStderr(),
        timedOut,
        errorCode: getErrnoCode(error),
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    });

    child.once("close", (exitCode, signal) => {
      finish({
        exitCode,
        signal,
        stderr: collectStderr(),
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
      message:
        "Docker CLI was not found on PATH. Install Docker Desktop (or Docker Engine) and try again.",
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
    const exitDetail = formatExitDetail({
      exitCode: childResult.exitCode,
      signal: childResult.signal,
      stderr: childResult.stderr,
      timedOut: childResult.timedOut,
    });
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

  const args = buildDockerExtractArgs(imageRef);
  return extractFromChildProcess("docker", args, targetDir, options);
}
