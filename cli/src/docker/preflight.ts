import { lstat } from "node:fs/promises";
import path from "node:path";
import { getErrnoCode, toErrorMessage } from "../lib/utils.js";
import {
  defaultDockerClient,
  type DockerClient,
  type DockerClientFailureKind,
} from "./client.js";
import {
  COMPOSE_FILENAME,
  defaultComposeClient,
  type ComposeClient,
  type ComposeFailureKind,
} from "./compose.js";

export type ComposeFileCheckResult =
  | { ok: true; dir: string; composePath: string }
  | {
      ok: false;
      kind: "missing-compose" | "invalid-compose" | "read-error";
      message: string;
    };

export type ComposeReadyResult =
  | { ok: true }
  | {
      ok: false;
      kind: DockerClientFailureKind | ComposeFailureKind;
      message: string;
    };

export async function ensureComposeFile(
  dir: string,
): Promise<ComposeFileCheckResult> {
  const resolvedDir = path.resolve(dir);
  const composePath = path.join(resolvedDir, COMPOSE_FILENAME);

  try {
    const stats = await lstat(composePath);
    if (stats.isSymbolicLink()) {
      return {
        ok: false,
        kind: "invalid-compose",
        message: `Refusing symbolic link at '${composePath}'.`,
      };
    }
    if (!stats.isFile()) {
      return {
        ok: false,
        kind: "invalid-compose",
        message: `Expected '${composePath}' to be a regular file.`,
      };
    }
    return { ok: true, dir: resolvedDir, composePath };
  } catch (error: unknown) {
    if (getErrnoCode(error) === "ENOENT") {
      return {
        ok: false,
        kind: "missing-compose",
        message: `No ${COMPOSE_FILENAME} found at '${composePath}'. Make sure you are inside a scenario directory created with 'rps pull'.`,
      };
    }
    return {
      ok: false,
      kind: "read-error",
      message: `Failed to inspect '${composePath}': ${toErrorMessage(error)}`,
    };
  }
}

export async function ensureComposeReady(
  dockerClient: Pick<DockerClient, "checkDaemon"> = defaultDockerClient,
  composeClient: Pick<ComposeClient, "checkCompose"> = defaultComposeClient,
): Promise<ComposeReadyResult> {
  const daemon = await dockerClient.checkDaemon();
  if (!daemon.ok) {
    return { ok: false, kind: daemon.kind, message: daemon.message };
  }

  const compose = await composeClient.checkCompose();
  if (!compose.ok) {
    return { ok: false, kind: compose.kind, message: compose.message };
  }

  return { ok: true };
}
