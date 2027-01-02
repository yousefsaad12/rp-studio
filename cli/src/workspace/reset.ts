import { copyFile, lstat, mkdir, rm, rmdir, unlink } from "node:fs/promises";
import path from "node:path";
import { getErrnoCode, toErrorMessage } from "../lib/utils.js";
import {
  scanWorkspaceChanges,
  type LoadSnapshotFailureKind,
} from "./snapshot.js";
import { resolveContainedPath, walkWorkspace } from "./walk.js";

export type ResetWorkspaceFailureKind =
  | LoadSnapshotFailureKind
  | "missing-starter-file"
  | "file-locked"
  | "reset-error";

export type ResetWorkspaceResult =
  | {
      ok: true;
      restored: string[];
      deleted: string[];
      removedRuntimeFiles: string[];
    }
  | {
      ok: false;
      kind: ResetWorkspaceFailureKind;
      message: string;
    };

function isFileLockError(error: unknown): boolean {
  const code = getErrnoCode(error);
  return code === "EBUSY" || code === "EPERM" || code === "EACCES";
}

async function pruneEmptyParents(
  fileAbsPath: string,
  stopAtRoot: string,
): Promise<void> {
  const resolvedRoot = path.resolve(stopAtRoot);
  let current = path.dirname(fileAbsPath);

  while (true) {
    const rel = path.relative(resolvedRoot, current);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
      break;
    }
    try {
      await rmdir(current);
      current = path.dirname(current);
    } catch {
      break;
    }
  }
}

async function verifyStarterBackups(
  starterDir: string,
  relPaths: readonly string[],
): Promise<{ ok: true } | { ok: false; kind: ResetWorkspaceFailureKind; message: string }> {
  for (const relPath of relPaths) {
    const starterPath = resolveContainedPath(starterDir, relPath);
    if (starterPath === null) {
      return {
        ok: false,
        kind: "invalid-snapshot",
        message: `Refusing unsafe path ${JSON.stringify(relPath)} during reset.`,
      };
    }

    try {
      const stats = await lstat(starterPath);
      if (!stats.isFile()) {
        return {
          ok: false,
          kind: "missing-starter-file",
          message: `Starter backup file '${relPath}' is missing or corrupted in '${starterDir}'. Re-pull with 'rps pull --force'.`,
        };
      }
    } catch {
      return {
        ok: false,
        kind: "missing-starter-file",
        message: `Starter backup file '${relPath}' is missing from '${starterDir}'. Re-pull with 'rps pull --force'.`,
      };
    }
  }

  return { ok: true };
}

export async function resetWorkspace(
  workspaceDir: string,
): Promise<ResetWorkspaceResult> {
  const scanned = await scanWorkspaceChanges(workspaceDir);
  if (!scanned.ok) {
    return {
      ok: false,
      kind: scanned.kind === "scan-error" ? "reset-error" : scanned.kind,
      message: scanned.message,
    };
  }

  const root = path.resolve(workspaceDir);
  const { changes, starterDir } = scanned;
  const toRestore = [...changes.modified, ...changes.deleted].sort();

  const backupCheck = await verifyStarterBackups(starterDir, toRestore);
  if (!backupCheck.ok) {
    return backupCheck;
  }

  const { runtimeDbFiles, symlinks } = await walkWorkspace(root);

  try {
    for (const relPath of toRestore) {
      const starterPath = resolveContainedPath(starterDir, relPath);
      const targetPath = resolveContainedPath(root, relPath);
      if (starterPath === null || targetPath === null) continue;

      await mkdir(path.dirname(targetPath), { recursive: true });
      await rm(targetPath, { recursive: true, force: true });
      await copyFile(starterPath, targetPath);
    }

    for (const relPath of [...changes.added, ...symlinks]) {
      const targetPath = resolveContainedPath(root, relPath);
      if (targetPath === null) continue;
      await unlink(targetPath).catch((error: unknown) => {
        if (getErrnoCode(error) !== "ENOENT") throw error;
      });
      await pruneEmptyParents(targetPath, root);
    }

    for (const relPath of runtimeDbFiles) {
      const targetPath = resolveContainedPath(root, relPath);
      if (targetPath === null) continue;
      await unlink(targetPath);
    }

    return {
      ok: true,
      restored: toRestore,
      deleted: changes.added,
      removedRuntimeFiles: runtimeDbFiles,
    };
  } catch (error: unknown) {
    if (isFileLockError(error)) {
      return {
        ok: false,
        kind: "file-locked",
        message: `Failed to reset workspace because a file is locked (${getErrnoCode(error)}): ${toErrorMessage(error)}. Stop any running container (rps down / docker compose down) and try again.`,
      };
    }
    return {
      ok: false,
      kind: "reset-error",
      message: `Failed to reset workspace '${root}': ${toErrorMessage(error)}`,
    };
  }
}
