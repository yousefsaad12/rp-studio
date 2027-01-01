import {
  classifyCommonFailure,
  formatExitDetail,
  isImageNotFoundResult,
  isPullCancelledResult,
  summarizeStderr,
  validateImageRefArg,
  type DockerClientResult,
  type ImageExistsResult,
} from "./errors.js";
import { spawnCommand, type CommandExecutor } from "./exec.js";

export type {
  DockerClientFailure,
  DockerClientFailureKind,
  DockerClientResult,
  DockerClientSuccess,
  ImageExistsResult,
} from "./errors.js";
export type {
  CommandExecOptions,
  CommandExecResult,
  CommandExecutor,
} from "./exec.js";

export const DEFAULT_DOCKER_CHECK_TIMEOUT_MS = 10_000;

export interface DockerClient {
  checkDaemon(): Promise<DockerClientResult>;
  imageExists(imageRef: string): Promise<ImageExistsResult>;
  pullImage(imageRef: string): Promise<DockerClientResult>;
}

export function createDockerClient(
  exec: CommandExecutor = spawnCommand,
): DockerClient {
  return {
    async checkDaemon(): Promise<DockerClientResult> {
      const result = await exec("docker", ["info"], {
        mode: "capture-stderr",
        timeoutMs: DEFAULT_DOCKER_CHECK_TIMEOUT_MS,
      });

      const commonFailure = classifyCommonFailure(
        result,
        "Docker daemon check",
        "daemon-unavailable",
      );
      if (commonFailure !== null) {
        return commonFailure;
      }

      if (result.exitCode === 0) {
        return { ok: true };
      }

      const detail = summarizeStderr(result.stderr);
      return {
        ok: false,
        kind: "daemon-unavailable",
        ...(result.exitCode !== null ? { exitCode: result.exitCode } : {}),
        message: detail
          ? `Docker daemon is not reachable (${formatExitDetail(result)}). Start Docker Desktop / Docker Engine and try again. Details: ${detail}`
          : `Docker daemon is not reachable (${formatExitDetail(result)}). Start Docker Desktop / Docker Engine and try again.`,
      };
    },

    async imageExists(imageRef: string): Promise<ImageExistsResult> {
      const refError = validateImageRefArg(imageRef);
      if (refError !== null) {
        return {
          ok: false,
          kind: "invalid-image-ref",
          message: refError,
        };
      }

      const result = await exec("docker", ["image", "inspect", imageRef], {
        mode: "capture-stderr",
        timeoutMs: DEFAULT_DOCKER_CHECK_TIMEOUT_MS,
      });

      const commonFailure = classifyCommonFailure(
        result,
        "Docker image lookup",
        "daemon-unavailable",
      );
      if (commonFailure !== null) {
        return commonFailure;
      }

      if (result.exitCode === 0) {
        return { ok: true, exists: true };
      }

      if (isImageNotFoundResult(result)) {
        return { ok: true, exists: false };
      }

      const detail = summarizeStderr(result.stderr);
      return {
        ok: false,
        kind: "daemon-unavailable",
        ...(result.exitCode !== null ? { exitCode: result.exitCode } : {}),
        message: detail
          ? `Failed to inspect local Docker image (${formatExitDetail(result)}). Details: ${detail}`
          : `Failed to inspect local Docker image (${formatExitDetail(result)}).`,
      };
    },

    async pullImage(imageRef: string): Promise<DockerClientResult> {
      const refError = validateImageRefArg(imageRef);
      if (refError !== null) {
        return {
          ok: false,
          kind: "invalid-image-ref",
          message: refError,
        };
      }

      const result = await exec("docker", ["pull", imageRef], {
        mode: "inherit",
      });

      const commonFailure = classifyCommonFailure(
        result,
        "Docker image pull",
        "pull-failed",
      );
      if (commonFailure !== null) {
        return commonFailure;
      }

      if (result.exitCode === 0) {
        return { ok: true };
      }

      if (isPullCancelledResult(result)) {
        return {
          ok: false,
          kind: "cancelled",
          ...(result.exitCode !== null ? { exitCode: result.exitCode } : {}),
          message: "Docker image pull was cancelled.",
        };
      }

      return {
        ok: false,
        kind: "pull-failed",
        ...(result.exitCode !== null ? { exitCode: result.exitCode } : {}),
        message: `Failed to pull image '${imageRef}' (${formatExitDetail(result)}). Check the scenario slug, --stack, and --version, verify registry authentication (docker login), or pass --no-pull if the image is already available locally.`,
      };
    },
  };
}

export const defaultDockerClient: DockerClient = createDockerClient();
