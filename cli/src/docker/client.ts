import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import path from "node:path";

export const DEFAULT_DOCKER_CHECK_TIMEOUT_MS = 10_000;
export const MAX_CAPTURED_STDERR_BYTES = 8_192;
const SIGKILL_GRACE_MS = 2_000;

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

export interface DockerClient {
  checkDaemon(): Promise<DockerClientResult>;
  imageExists(imageRef: string): Promise<ImageExistsResult>;
  pullImage(imageRef: string): Promise<DockerClientResult>;
}

export interface CommandExecOptions {

  mode: "capture-stderr" | "inherit";
  timeoutMs?: number;
}

export interface CommandExecResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stderr: string;
  timedOut: boolean;
  errorCode?: string;
  errorMessage?: string;
}

export type CommandExecutor = (
  command: string,
  args: readonly string[],
  options: CommandExecOptions,
) => Promise<CommandExecResult>;

const UNSAFE_IMAGE_REF_CHARS = /[\s\x00-\x1f\x7f]/;


export function validateImageRefArg(imageRef: string): string | null {
  if (!imageRef || imageRef.startsWith("-") || UNSAFE_IMAGE_REF_CHARS.test(imageRef)) {
    return `Refusing unsafe Docker image reference ${JSON.stringify(imageRef)}.`;
  }
  return null;
}

function getErrnoCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    return typeof error.code === "string" ? error.code : undefined;
  }
  return undefined;
}

/**
 * On Windows, CreateProcess searches the current working directory before PATH
 * for unqualified binary names (CWD binary hijacking). Resolving strictly from
 * absolute PATH entries guarantees a rogue `docker.exe` in cwd is never executed.
 */
function resolveWindowsExecutable(command: string): string | null {
  if (command.includes("\\") || command.includes("/")) {
    return command;
  }

  const exeName = command.toLowerCase().endsWith(".exe")
    ? command
    : `${command}.exe`;
  const pathEnv = process.env.PATH ?? "";

  for (const rawEntry of pathEnv.split(path.delimiter)) {
    const dir = rawEntry.trim().replace(/^"+|"+$/g, "");
    if (!dir || !path.isAbsolute(dir)) {
      continue;
    }

    const candidate = path.join(dir, exeName);
    try {
      if (statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // Entry does not exist or is unreadable; continue searching PATH.
    }
  }

  return null;
}

export function spawnCommand(
  command: string,
  args: readonly string[],
  options: CommandExecOptions,
): Promise<CommandExecResult> {
  let executable = command;
  if (process.platform === "win32") {
    const resolved = resolveWindowsExecutable(command);
    if (resolved === null) {
      return Promise.resolve({
        exitCode: null,
        signal: null,
        stderr: "",
        timedOut: false,
        errorCode: "ENOENT",
        errorMessage: `spawn ${command} ENOENT`,
      });
    }
    executable = resolved;
  }

  return new Promise((resolve) => {
    let settled = false;
    let timedOut = false;
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const stderrChunks: Buffer[] = [];
    let stderrBytes = 0;

    const finish = (result: CommandExecResult): void => {
      if (settled) return;
      settled = true;
      if (timeoutTimer !== undefined) clearTimeout(timeoutTimer);
      if (killTimer !== undefined) clearTimeout(killTimer);
      resolve(result);
    };

    const child = spawn(executable, [...args], {
      shell: false,
      stdio:
        options.mode === "inherit"
          ? "inherit"
          : ["ignore", "ignore", "pipe"],
      windowsHide: options.mode === "capture-stderr",
    });

    if (options.mode === "capture-stderr" && child.stderr) {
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
    }

    if (options.timeoutMs !== undefined && options.timeoutMs > 0) {
      timeoutTimer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGTERM");
        killTimer = setTimeout(() => {
          child.kill("SIGKILL");
        }, SIGKILL_GRACE_MS);
        killTimer.unref();
      }, options.timeoutMs);
    }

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
}
