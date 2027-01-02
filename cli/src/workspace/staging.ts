import { randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { getErrnoCode, toErrorMessage } from "../lib/utils.js";

export interface ValidatedTargetDir {
  targetDir: string;
  exists: boolean;
  isEmpty: boolean;
}

export type TargetDirValidationResult =
  | ({ ok: true } & ValidatedTargetDir)
  | { ok: false; message: string };

export class StagingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StagingError";
  }
}

function normalizeForComparison(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === "win32" || process.platform === "darwin"
    ? resolved.toLowerCase()
    : resolved;
}

function isSameOrAncestor(ancestor: string, descendant: string): boolean {
  const rel = path.relative(
    normalizeForComparison(ancestor),
    normalizeForComparison(descendant),
  );
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export async function validateTargetDir(
  rawDir: string,
  options: { force: boolean; cwd?: string },
): Promise<TargetDirValidationResult> {
  const trimmed = rawDir.trim();
  if (!trimmed) {
    return {
      ok: false,
      message: "Target directory (--dir) must be a non-empty path.",
    };
  }

  const cwd = path.resolve(options.cwd ?? process.cwd());
  const targetDir = path.resolve(cwd, trimmed);

  if (path.dirname(targetDir) === targetDir) {
    return {
      ok: false,
      message: `Refusing to pull into filesystem root '${targetDir}'. Specify a dedicated subdirectory with --dir.`,
    };
  }

  if (isSameOrAncestor(targetDir, cwd)) {
    return {
      ok: false,
      message: `Refusing to pull into '${targetDir}' because it is the current working directory or one of its parent directories. Specify a dedicated subdirectory with --dir.`,
    };
  }

  let stats;
  try {
    stats = await lstat(targetDir);
  } catch (error: unknown) {
    if (getErrnoCode(error) === "ENOENT") {
      return { ok: true, targetDir, exists: false, isEmpty: true };
    }
    return {
      ok: false,
      message: `Failed to inspect target directory '${targetDir}': ${toErrorMessage(error)}`,
    };
  }

  if (stats.isSymbolicLink()) {
    return {
      ok: false,
      message: `Refusing to pull into '${targetDir}' because it is a symbolic link.`,
    };
  }

  if (!stats.isDirectory()) {
    return {
      ok: false,
      message: `Target path '${targetDir}' already exists and is not a directory.`,
    };
  }

  let entries: string[];
  try {
    entries = await readdir(targetDir);
  } catch (error: unknown) {
    return {
      ok: false,
      message: `Failed to read target directory '${targetDir}': ${toErrorMessage(error)}`,
    };
  }

  const isEmpty = entries.length === 0;
  if (!isEmpty && !options.force) {
    return {
      ok: false,
      message: `Target directory '${targetDir}' already exists and is not empty. Pass --force to overwrite or choose a different path with --dir.`,
    };
  }

  return { ok: true, targetDir, exists: true, isEmpty };
}

export async function createSiblingStageDir(
  targetDir: string,
): Promise<string> {
  const parentDir = path.dirname(targetDir);
  await mkdir(parentDir, { recursive: true });
  return mkdtemp(path.join(parentDir, ".rp-studio-pull-"));
}

export async function commitStagedDir(
  stageDir: string,
  targetDir: string,
  targetExisted: boolean,
): Promise<void> {
  if (!targetExisted) {
    await rename(stageDir, targetDir);
    return;
  }

  const backupDir = path.join(
    path.dirname(targetDir),
    `.rp-studio-backup-${randomUUID()}`,
  );

  await rename(targetDir, backupDir);
  try {
    await rename(stageDir, targetDir);
  } catch (swapError: unknown) {
    await rename(backupDir, targetDir).catch(() => {});
    throw swapError;
  }

  await rm(backupDir, { recursive: true, force: true }).catch(() => {});
}

export async function cleanupDir(dirPath: string): Promise<void> {
  await rm(dirPath, { recursive: true, force: true }).catch(() => {});
}

/**
 * Execute-Around transaction helper: creates a sibling staging directory,
 * runs `work(stageDir)`, atomically commits into `target.targetDir`, and
 * guarantees staging cleanup on any failure.
 */
export async function withSiblingStage<T>(
  target: Pick<ValidatedTargetDir, "targetDir" | "exists">,
  work: (stageDir: string) => Promise<T>,
): Promise<T> {
  let stageDir: string;
  try {
    stageDir = await createSiblingStageDir(target.targetDir);
  } catch (error: unknown) {
    throw new StagingError(
      `Failed to prepare staging directory for '${target.targetDir}': ${toErrorMessage(error)}`,
    );
  }

  let committed = false;
  try {
    const result = await work(stageDir);
    try {
      await commitStagedDir(stageDir, target.targetDir, target.exists);
      committed = true;
    } catch (error: unknown) {
      throw new StagingError(
        `Failed to move extracted workspace into '${target.targetDir}': ${toErrorMessage(error)}`,
      );
    }
    return result;
  } finally {
    if (!committed) {
      await cleanupDir(stageDir);
    }
  }
}
