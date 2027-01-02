import { spawn, type ChildProcess } from "node:child_process";
import { statSync } from "node:fs";
import path from "node:path";
import type { Readable } from "node:stream";
import { getErrnoCode, toErrorMessage } from "../lib/utils.js";

export const MAX_CAPTURED_STDERR_BYTES = 8_192;
export const MAX_CAPTURED_OUTPUT_BYTES = 16_384;
export const SIGKILL_GRACE_MS = 2_000;

export type CommandExecMode = "capture-stderr" | "capture-output" | "inherit";

export interface CommandExecOptions {
  mode: CommandExecMode;
  timeoutMs?: number;
  cwd?: string;
  maxOutputBytes?: number;
}

export interface CommandExecResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout?: string;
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

export interface BoundedStreamCollector {
  attach(stream: Readable | null): void;
  read(): string;
}

/**
 * Drains a child's stream continuously (preventing OS pipe deadlocks)
 * while storing at most `maxBytes` in memory.
 */
export function createBoundedCollector(
  maxBytes: number = MAX_CAPTURED_STDERR_BYTES,
): BoundedStreamCollector {
  const chunks: Buffer[] = [];
  let capturedBytes = 0;

  return {
    attach(stream: Readable | null): void {
      if (!stream) return;
      stream.on("data", (chunk: Buffer) => {
        if (capturedBytes >= maxBytes) return;
        const remaining = maxBytes - capturedBytes;
        chunks.push(
          chunk.length > remaining ? chunk.subarray(0, remaining) : chunk,
        );
        capturedBytes += Math.min(chunk.length, remaining);
      });
    },
    read(): string {
      return Buffer.concat(chunks).toString("utf8").trim();
    },
  };
}

export const createStderrCollector = createBoundedCollector;

/**
 * Escalates SIGTERM -> SIGKILL after `graceMs` using an unref'd timer so the
 * fallback timer never keeps the Node event loop alive. Returns a cancel fn.
 */
export function killChildWithGrace(
  child: ChildProcess,
  graceMs: number = SIGKILL_GRACE_MS,
): () => void {
  child.kill("SIGTERM");
  const timer = setTimeout(() => {
    child.kill("SIGKILL");
  }, graceMs);
  timer.unref();
  return () => clearTimeout(timer);
}

/**
 * On Windows, CreateProcess searches the current working directory before PATH
 * for unqualified binary names (CWD binary hijacking). Resolving strictly from
 * absolute PATH entries guarantees a rogue `docker.exe` in cwd is never executed.
 */
export function resolveExecutable(command: string): string | null {
  if (
    process.platform !== "win32" ||
    command.includes("\\") ||
    command.includes("/")
  ) {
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

function stdioForMode(
  mode: CommandExecMode,
): "inherit" | ["ignore", "pipe", "pipe"] | ["ignore", "ignore", "pipe"] {
  if (mode === "inherit") return "inherit";
  if (mode === "capture-output") return ["ignore", "pipe", "pipe"];
  return ["ignore", "ignore", "pipe"];
}

export function spawnCommand(
  command: string,
  args: readonly string[],
  options: CommandExecOptions,
): Promise<CommandExecResult> {
  const executable = resolveExecutable(command);
  if (executable === null) {
    return Promise.resolve({
      exitCode: null,
      signal: null,
      stdout: "",
      stderr: "",
      timedOut: false,
      errorCode: "ENOENT",
      errorMessage: `spawn ${command} ENOENT`,
    });
  }

  return new Promise((resolve) => {
    let settled = false;
    let timedOut = false;
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
    let cancelKillTimer: (() => void) | undefined;

    const maxOut = options.maxOutputBytes ?? MAX_CAPTURED_OUTPUT_BYTES;
    const stdout = createBoundedCollector(maxOut);
    const stderr = createBoundedCollector(
      options.mode === "capture-output"
        ? maxOut
        : (options.maxOutputBytes ?? MAX_CAPTURED_STDERR_BYTES),
    );

    const finish = (result: CommandExecResult): void => {
      if (settled) return;
      settled = true;
      if (timeoutTimer !== undefined) clearTimeout(timeoutTimer);
      cancelKillTimer?.();
      resolve(result);
    };

    const child = spawn(executable, [...args], {
      shell: false,
      stdio: stdioForMode(options.mode),
      windowsHide: options.mode !== "inherit",
      ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
    });

    if (options.mode === "capture-output") {
      stdout.attach(child.stdout);
      stderr.attach(child.stderr);
    } else if (options.mode === "capture-stderr") {
      stderr.attach(child.stderr);
    }

    if (options.timeoutMs !== undefined && options.timeoutMs > 0) {
      timeoutTimer = setTimeout(() => {
        timedOut = true;
        cancelKillTimer = killChildWithGrace(child);
      }, options.timeoutMs);
    }

    child.once("error", (error: unknown) => {
      finish({
        exitCode: null,
        signal: null,
        stdout: stdout.read(),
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
        stdout: stdout.read(),
        stderr: stderr.read(),
        timedOut,
      });
    });
  });
}
