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
  type CommandExecOptions,
  type CommandExecResult,
  type CommandExecutor,
} from "./exec.js";

export const COMPOSE_FILENAME = "docker-compose.yml";
export const DEFAULT_APP_SERVICE = "app";
export const DEFAULT_COMPOSE_CHECK_TIMEOUT_MS = 10_000;
export const DEFAULT_COMPOSE_UP_TIMEOUT_MS = 120_000;
export const DEFAULT_COMPOSE_DOWN_TIMEOUT_MS = 60_000;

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
export type ComposeRunningResult =
  | { ok: true; running: boolean }
  | ComposeFailure;
export type ComposeLogsResult = { ok: true; logs: string } | ComposeFailure;

export interface ComposeClient {
  checkCompose(): Promise<ComposeActionResult>;
  up(
    projectDir: string,
    options?: { build?: boolean },
  ): Promise<ComposeActionResult>;
  down(
    projectDir: string,
    options?: { volumes?: boolean },
  ): Promise<ComposeActionResult>;
  isServiceRunning(
    projectDir: string,
    service?: string,
  ): Promise<ComposeRunningResult>;
  getServiceLogs(
    projectDir: string,
    service?: string,
    tailLines?: number,
  ): Promise<ComposeLogsResult>;
  execService(
    projectDir: string,
    service: string,
    command: string,
  ): Promise<ComposeActionResult>;
}

export function buildComposeBaseArgs(projectDir: string): string[] {
  const resolved = path.resolve(projectDir);
  return [
    "compose",
    "-f",
    path.join(resolved, COMPOSE_FILENAME),
    "--project-directory",
    resolved,
  ];
}

function invalidServiceFailure(service: string): ComposeFailure | null {
  if (VALID_SERVICE_NAME.test(service)) return null;
  return {
    ok: false,
    kind: "invalid-argument",
    message: `Refusing unsafe Docker Compose service name ${JSON.stringify(service)}.`,
  };
}

function withDetail(base: string, stderr: string): string {
  const detail = summarizeStderr(stderr);
  return detail ? `${base} Details: ${detail}` : base;
}

interface RunComposeSpec {
  args: readonly string[];
  execOptions: CommandExecOptions;
  actionLabel: string;
  failureKind?: ComposeFailureKind;
  cancelledMessage?: string;
  formatFailure: (result: CommandExecResult) => string;
}

export function createComposeClient(
  exec: CommandExecutor = spawnCommand,
): ComposeClient {
  async function runCompose(
    spec: RunComposeSpec,
  ): Promise<{ ok: true; result: CommandExecResult } | ComposeFailure> {
    const result = await exec("docker", spec.args, spec.execOptions);
    const common = classifyCommonFailure(
      result,
      spec.actionLabel,
      "compose-failed",
    );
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

    return {
      ok: false,
      kind: spec.failureKind ?? "compose-failed",
      ...(result.exitCode !== null ? { exitCode: result.exitCode } : {}),
      message: spec.formatFailure(result),
    };
  }

  return {
    async checkCompose(): Promise<ComposeActionResult> {
      const res = await runCompose({
        args: ["compose", "version"],
        execOptions: {
          mode: "capture-stderr",
          timeoutMs: DEFAULT_COMPOSE_CHECK_TIMEOUT_MS,
        },
        actionLabel: "Docker Compose check",
        failureKind: "compose-unavailable",
        formatFailure: (r) =>
          withDetail(
            `Docker Compose v2 is not available (${formatExitDetail(r)}). Install or enable the Docker Compose v2 plugin.`,
            r.stderr,
          ),
      });
      return res.ok ? { ok: true } : res;
    },

    async up(
      projectDir: string,
      options: { build?: boolean } = {},
    ): Promise<ComposeActionResult> {
      const resolved = path.resolve(projectDir);
      const build = Boolean(options.build);
      const res = await runCompose({
        args: [
          ...buildComposeBaseArgs(resolved),
          "up",
          "-d",
          build ? "--build" : "--no-build",
        ],
        execOptions: build
          ? { mode: "inherit", cwd: resolved }
          : {
              mode: "capture-stderr",
              timeoutMs: DEFAULT_COMPOSE_UP_TIMEOUT_MS,
              cwd: resolved,
            },
        actionLabel: "Docker Compose up",
        cancelledMessage: "Container startup was cancelled.",
        formatFailure: (r) => {
          const hint = PORT_CONFLICT_PATTERN.test(r.stderr)
            ? " Another process or scenario is using the required port — stop it (e.g. 'rps down') and try again."
            : "";
          return withDetail(
            `Failed to start scenario container (${formatExitDetail(r)}).${hint}`,
            r.stderr,
          );
        },
      });
      return res.ok ? { ok: true } : res;
    },

    async down(
      projectDir: string,
      options: { volumes?: boolean } = {},
    ): Promise<ComposeActionResult> {
      const resolved = path.resolve(projectDir);
      const res = await runCompose({
        args: [
          ...buildComposeBaseArgs(resolved),
          "down",
          "--remove-orphans",
          ...(options.volumes ? ["-v"] : []),
        ],
        execOptions: {
          mode: "capture-stderr",
          timeoutMs: DEFAULT_COMPOSE_DOWN_TIMEOUT_MS,
          cwd: resolved,
        },
        actionLabel: "Docker Compose down",
        formatFailure: (r) =>
          withDetail(
            `Failed to stop scenario container (${formatExitDetail(r)}).`,
            r.stderr,
          ),
      });
      return res.ok ? { ok: true } : res;
    },

    async isServiceRunning(
      projectDir: string,
      service: string = DEFAULT_APP_SERVICE,
    ): Promise<ComposeRunningResult> {
      const badName = invalidServiceFailure(service);
      if (badName) return badName;

      const resolved = path.resolve(projectDir);
      const res = await runCompose({
        args: [
          ...buildComposeBaseArgs(resolved),
          "ps",
          "--status",
          "running",
          "--services",
        ],
        execOptions: {
          mode: "capture-output",
          timeoutMs: DEFAULT_COMPOSE_CHECK_TIMEOUT_MS,
          cwd: resolved,
        },
        actionLabel: "Docker Compose status",
        formatFailure: (r) =>
          withDetail(
            `Failed to check container status (${formatExitDetail(r)}).`,
            r.stderr,
          ),
      });
      if (!res.ok) return res;

      const running = (res.result.stdout ?? "")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .includes(service);
      return { ok: true, running };
    },

    async getServiceLogs(
      projectDir: string,
      service: string = DEFAULT_APP_SERVICE,
      tailLines: number = 25,
    ): Promise<ComposeLogsResult> {
      const badName = invalidServiceFailure(service);
      if (badName) return badName;

      const safeTail = Math.max(1, Math.min(200, Math.floor(tailLines)));
      const resolved = path.resolve(projectDir);
      const res = await runCompose({
        args: [
          ...buildComposeBaseArgs(resolved),
          "logs",
          "--no-color",
          "--tail",
          String(safeTail),
          service,
        ],
        execOptions: {
          mode: "capture-output",
          timeoutMs: DEFAULT_COMPOSE_CHECK_TIMEOUT_MS,
          cwd: resolved,
        },
        actionLabel: "Docker Compose logs",
        formatFailure: (r) =>
          withDetail(
            `Failed to read container logs (${formatExitDetail(r)}).`,
            r.stderr,
          ),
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

    async execService(
      projectDir: string,
      service: string,
      command: string,
    ): Promise<ComposeActionResult> {
      const badName = invalidServiceFailure(service);
      if (badName) return badName;
      if (!command.trim()) {
        return {
          ok: false,
          kind: "invalid-argument",
          message: "Container exec command must be a non-empty string.",
        };
      }

      const resolved = path.resolve(projectDir);
      const res = await runCompose({
        args: [
          ...buildComposeBaseArgs(resolved),
          "exec",
          "-T",
          service,
          "sh",
          "-c",
          command,
        ],
        execOptions: { mode: "inherit", cwd: resolved },
        actionLabel: "Docker Compose exec",
        cancelledMessage: "Command execution inside container was cancelled.",
        formatFailure: (r) =>
          `Command inside '${service}' container ${formatExitDetail(r)}.`,
      });
      return res.ok ? { ok: true } : res;
    },
  };
}

export const defaultComposeClient: ComposeClient = createComposeClient();
