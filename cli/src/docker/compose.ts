import path from "node:path";
import {
  classifyCommonFailure,
  formatExitDetail,
  isInterruptedResult,
  stripAnsiAndControlChars,
  summarizeStderr,
} from "./errors.js";
import {
  spawnCommand,
  type CommandExecMode,
  type CommandExecResult,
  type CommandExecutor,
} from "./exec.js";

export const COMPOSE_FILENAME = "docker-compose.yml";
export const DEFAULT_APP_SERVICE = "app";
export const DEFAULT_COMPOSE_CHECK_TIMEOUT_MS = 10_000;
export const DEFAULT_COMPOSE_UP_TIMEOUT_MS = 120_000;
export const DEFAULT_COMPOSE_DOWN_TIMEOUT_MS = 60_000;
const ONE_SHOT_HOST_TIMEOUT_BUFFER_MS = 5_000;
const ONE_SHOT_MAX_OUTPUT_BYTES = 65_536;

const VALID_SERVICE_NAME = /^[a-z0-9][a-z0-9_-]*$/i;
const PORT_CONFLICT_PATTERN =
  /port is already allocated|address already in use|bind.*failed/i;

export type ComposeFailureKind =
  | "invalid-argument"
  | "docker-not-installed"
  | "compose-unavailable"
  | "timeout"
  | "cancelled"
  | "compose-failed";

export interface ComposeFailure {
  ok: false;
  kind: ComposeFailureKind;
  exitCode?: number;
  message: string;
}

export type ComposeActionResult = { ok: true } | ComposeFailure;
export type ComposeRunningResult = { ok: true; running: boolean } | ComposeFailure;
export type ComposeLogsResult = { ok: true; logs: string } | ComposeFailure;
export type ComposeOneShotResult =
  | {
      ok: true;
      exitCode: number | null;
      stdout: string;
      stderr: string;
      timedOut: boolean;
    }
  | ComposeFailure;

export interface ComposeClient {
  checkCompose(): Promise<ComposeActionResult>;
  up(projectDir: string, options?: { build?: boolean }): Promise<ComposeActionResult>;
  down(projectDir: string, options?: { volumes?: boolean }): Promise<ComposeActionResult>;
  isServiceRunning(projectDir: string, service?: string): Promise<ComposeRunningResult>;
  getServiceLogs(projectDir: string, service?: string, tailLines?: number): Promise<ComposeLogsResult>;
  execService(projectDir: string, service: string, command: string): Promise<ComposeActionResult>;
  runOneShot(
    projectDir: string,
    service: string,
    command: string,
    timeoutMs: number,
  ): Promise<ComposeOneShotResult>;
}

export function buildComposeBaseArgs(projectDir: string): string[] {
  const resolved = path.resolve(projectDir);
  return ["compose", "-f", path.join(resolved, COMPOSE_FILENAME), "--project-directory", resolved];
}

function invalidServiceFailure(service: string): ComposeFailure | null {
  if (VALID_SERVICE_NAME.test(service)) return null;
  return {
    ok: false,
    kind: "invalid-argument",
    message: `Refusing unsafe Docker Compose service name ${JSON.stringify(service)}.`,
  };
}

interface ComposeCallSpec {
  projectDir?: string;
  subArgs: readonly string[];
  mode: CommandExecMode;
  timeoutMs?: number;
  actionLabel: string;
  failurePrefix: string;
  failureKind?: ComposeFailureKind;
  cancelledMessage?: string;
  extraHint?: (stderr: string) => string;
  includeStderr?: boolean;
}

export function createComposeClient(
  exec: CommandExecutor = spawnCommand,
): ComposeClient {
  async function runCompose(
    spec: ComposeCallSpec,
  ): Promise<{ ok: true; result: CommandExecResult } | ComposeFailure> {
    const resolvedDir =
      spec.projectDir !== undefined ? path.resolve(spec.projectDir) : undefined;
    const args =
      resolvedDir !== undefined
        ? [...buildComposeBaseArgs(resolvedDir), ...spec.subArgs]
        : ["compose", ...spec.subArgs];

    const result = await exec("docker", args, {
      mode: spec.mode,
      ...(spec.timeoutMs !== undefined ? { timeoutMs: spec.timeoutMs } : {}),
      ...(resolvedDir !== undefined ? { cwd: resolvedDir } : {}),
    });

    const common = classifyCommonFailure(result, spec.actionLabel, "compose-failed");
    if (common !== null) return common;
    if (result.exitCode === 0) return { ok: true, result };

    if (spec.cancelledMessage && isInterruptedResult(result)) {
      return {
        ok: false,
        kind: "cancelled",
        ...(result.exitCode !== null ? { exitCode: result.exitCode } : {}),
        message: spec.cancelledMessage,
      };
    }

    const hint = spec.extraHint ? spec.extraHint(result.stderr) : "";
    const detail = spec.includeStderr === false ? undefined : summarizeStderr(result.stderr);
    const base = `${spec.failurePrefix} (${formatExitDetail(result)}).${hint}`;
    return {
      ok: false,
      kind: spec.failureKind ?? "compose-failed",
      ...(result.exitCode !== null ? { exitCode: result.exitCode } : {}),
      message: detail ? `${base} Details: ${detail}` : base,
    };
  }

  return {
    async checkCompose(): Promise<ComposeActionResult> {
      const res = await runCompose({
        subArgs: ["version"],
        mode: "capture-stderr",
        timeoutMs: DEFAULT_COMPOSE_CHECK_TIMEOUT_MS,
        actionLabel: "Docker Compose check",
        failureKind: "compose-unavailable",
        failurePrefix: "Docker Compose v2 is not available",
        extraHint: () => " Install or enable the Docker Compose v2 plugin.",
      });
      return res.ok ? { ok: true } : res;
    },

    async up(projectDir, options = {}): Promise<ComposeActionResult> {
      const build = Boolean(options.build);
      const res = await runCompose({
        projectDir,
        subArgs: ["up", "-d", build ? "--build" : "--no-build"],
        mode: build ? "inherit" : "capture-stderr",
        ...(build ? {} : { timeoutMs: DEFAULT_COMPOSE_UP_TIMEOUT_MS }),
        actionLabel: "Docker Compose up",
        failurePrefix: "Failed to start scenario container",
        cancelledMessage: "Container startup was cancelled.",
        extraHint: (stderr) =>
          PORT_CONFLICT_PATTERN.test(stderr)
            ? " Another process or scenario is using the required port — stop it (e.g. 'rps down') and try again."
            : "",
      });
      return res.ok ? { ok: true } : res;
    },

    async down(projectDir, options = {}): Promise<ComposeActionResult> {
      const res = await runCompose({
        projectDir,
        subArgs: ["down", "--remove-orphans", ...(options.volumes ? ["-v"] : [])],
        mode: "capture-stderr",
        timeoutMs: DEFAULT_COMPOSE_DOWN_TIMEOUT_MS,
        actionLabel: "Docker Compose down",
        failurePrefix: "Failed to stop scenario container",
      });
      return res.ok ? { ok: true } : res;
    },

    async isServiceRunning(projectDir, service = DEFAULT_APP_SERVICE): Promise<ComposeRunningResult> {
      const badName = invalidServiceFailure(service);
      if (badName) return badName;

      const res = await runCompose({
        projectDir,
        subArgs: ["ps", "--status", "running", "--services"],
        mode: "capture-output",
        timeoutMs: DEFAULT_COMPOSE_CHECK_TIMEOUT_MS,
        actionLabel: "Docker Compose status",
        failurePrefix: "Failed to check container status",
      });
      if (!res.ok) return res;

      const running = (res.result.stdout ?? "")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .includes(service);
      return { ok: true, running };
    },

    async getServiceLogs(projectDir, service = DEFAULT_APP_SERVICE, tailLines = 25): Promise<ComposeLogsResult> {
      const badName = invalidServiceFailure(service);
      if (badName) return badName;

      const safeTail = Math.max(1, Math.min(200, Math.floor(tailLines)));
      const res = await runCompose({
        projectDir,
        subArgs: ["logs", "--no-color", "--tail", String(safeTail), service],
        mode: "capture-output",
        timeoutMs: DEFAULT_COMPOSE_CHECK_TIMEOUT_MS,
        actionLabel: "Docker Compose logs",
        failurePrefix: "Failed to read container logs",
      });
      if (!res.ok) return res;

      const combined = [res.result.stdout ?? "", res.result.stderr]
        .filter((part) => part.trim().length > 0)
        .join("\n");
      const logs = stripAnsiAndControlChars(combined)
        .split(/\r?\n/)
        .map((line) => line.trimEnd())
        .filter((line) => line.trim().length > 0)
        .join("\n");
      return { ok: true, logs };
    },

    async execService(projectDir, service, command): Promise<ComposeActionResult> {
      const badName = invalidServiceFailure(service);
      if (badName) return badName;
      if (!command.trim()) {
        return {
          ok: false,
          kind: "invalid-argument",
          message: "Container exec command must be a non-empty string.",
        };
      }

      const res = await runCompose({
        projectDir,
        subArgs: ["exec", "-T", service, "sh", "-c", command],
        mode: "inherit",
        actionLabel: "Docker Compose exec",
        failurePrefix: `Command inside '${service}' container failed`,
        cancelledMessage: "Command execution inside container was cancelled.",
        includeStderr: false,
      });
      return res.ok ? { ok: true } : res;
    },

    async runOneShot(projectDir, service, command, timeoutMs): Promise<ComposeOneShotResult> {
      const badName = invalidServiceFailure(service);
      if (badName) return badName;
      if (!command.trim()) {
        return {
          ok: false,
          kind: "invalid-argument",
          message: "Container run command must be a non-empty string.",
        };
      }

      const resolved = path.resolve(projectDir);
      const args = [
        ...buildComposeBaseArgs(resolved),
        "run",
        "--rm",
        "--no-deps",
        "--no-ports",
        "-T",
        service,
        "sh",
        "-c",
        command,
      ];

      const result = await exec("docker", args, {
        mode: "capture-output",
        timeoutMs: Math.max(1_000, timeoutMs) + ONE_SHOT_HOST_TIMEOUT_BUFFER_MS,
        cwd: resolved,
        maxOutputBytes: ONE_SHOT_MAX_OUTPUT_BYTES,
      });

      if (result.errorCode === "ENOENT") {
        return {
          ok: false,
          kind: "docker-not-installed",
          message:
            "Docker CLI was not found on PATH. Install Docker Desktop (or Docker Engine) and try again.",
        };
      }
      if (result.errorCode !== undefined) {
        const detail = result.errorMessage
          ? summarizeStderr(result.errorMessage)
          : undefined;
        return {
          ok: false,
          kind: "compose-failed",
          message: detail
            ? `Failed to execute Docker CLI (${result.errorCode}): ${detail}`
            : `Failed to execute Docker CLI (${result.errorCode}).`,
        };
      }

      return {
        ok: true,
        exitCode: result.exitCode,
        stdout: result.stdout ?? "",
        stderr: result.stderr,
        timedOut: result.timedOut,
      };
    },
  };
}

export const defaultComposeClient: ComposeClient = createComposeClient();
