import { spawn } from "node:child_process";

export type DockerFailureKind =
  | "docker-not-installed"
  | "daemon-unavailable"
  | "build-failed"
  | "push-failed";

export interface DockerSuccess {
  ok: true;
}

export interface DockerFailure {
  ok: false;
  kind: DockerFailureKind;
  exitCode?: number;
  message: string;
}

export type DockerResult = DockerSuccess | DockerFailure;

export interface DockerRunner {
  checkDaemon(): Promise<DockerResult>;
  buildImage(dir: string, imageRef: string): Promise<DockerResult>;
  pushImage(imageRef: string): Promise<DockerResult>;
}

export interface CommandExecOptions {
  stdio: "ignore" | "inherit";
}

export interface CommandExecResult {
  exitCode: number | null;
  errorCode?: string;
  errorMessage?: string;
}

export type CommandExecutor = (
  command: string,
  args: readonly string[],
  options: CommandExecOptions,
) => Promise<CommandExecResult>;

function getErrnoCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

export function spawnCommand(
  command: string,
  args: readonly string[],
  options: CommandExecOptions,
): Promise<CommandExecResult> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: CommandExecResult): void => {
      if (!settled) {
        settled = true;
        resolve(result);
      }
    };

    const child = spawn(command, [...args], {
      shell: false,
      stdio: options.stdio,
    });

    child.once("error", (error: unknown) => {
      const errorCode = getErrnoCode(error);
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      finish({ exitCode: null, errorCode, errorMessage });
    });

    child.once("close", (exitCode) => {
      finish({ exitCode });
    });
  });
}

export function createDockerRunner(
  exec: CommandExecutor = spawnCommand,
): DockerRunner {
  return {
    async checkDaemon(): Promise<DockerResult> {
      const res = await exec("docker", ["info"], { stdio: "ignore" });

      if (res.errorCode === "ENOENT") {
        return {
          ok: false,
          kind: "docker-not-installed",
          message:
            "Docker CLI was not found on PATH. Install Docker Desktop (or pass --no-build to only stamp files).",
        };
      }

      if (res.errorMessage || res.exitCode !== 0) {
        return {
          ok: false,
          kind: "daemon-unavailable",
          exitCode: res.exitCode ?? undefined,
          message:
            "Docker daemon is not running or unreachable. Start Docker Desktop and try again (or pass --no-build to only stamp files).",
        };
      }

      return { ok: true };
    },

    async buildImage(dir: string, imageRef: string): Promise<DockerResult> {
      const res = await exec("docker", ["build", "-t", imageRef, dir], {
        stdio: "inherit",
      });

      if (res.errorCode === "ENOENT") {
        return {
          ok: false,
          kind: "docker-not-installed",
          message:
            "Docker CLI was not found on PATH. Install Docker Desktop (or pass --no-build to only stamp files).",
        };
      }

      if (res.errorMessage || res.exitCode !== 0) {
        const codeLabel =
          res.exitCode !== null ? `exit code ${res.exitCode}` : res.errorMessage ?? "unknown error";
        return {
          ok: false,
          kind: "build-failed",
          exitCode: res.exitCode ?? undefined,
          message: `docker build failed for ${imageRef} (${codeLabel}).`,
        };
      }

      return { ok: true };
    },

    async pushImage(imageRef: string): Promise<DockerResult> {
      const res = await exec("docker", ["push", imageRef], {
        stdio: "inherit",
      });

      if (res.errorCode === "ENOENT") {
        return {
          ok: false,
          kind: "docker-not-installed",
          message:
            "Docker CLI was not found on PATH. Install Docker Desktop to push images.",
        };
      }

      if (res.errorMessage || res.exitCode !== 0) {
        const codeLabel =
          res.exitCode !== null
            ? `exit code ${res.exitCode}`
            : (res.errorMessage ?? "unknown error");
        return {
          ok: false,
          kind: "push-failed",
          exitCode: res.exitCode ?? undefined,
          message: `docker push failed for ${imageRef} (${codeLabel}). Make sure you are logged in (e.g. docker login ghcr.io).`,
        };
      }

      return { ok: true };
    },
  };
}

export const defaultDockerRunner: DockerRunner = createDockerRunner();
