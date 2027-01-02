import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

export const SNAPSHOT_DIR_NAME = ".rp-studio";
export const SNAPSHOT_FILE_NAME = "snapshot.json";
export const STARTER_DIR_NAME = "starter";
export const SNAPSHOT_SCHEMA_VERSION = 1;

const IGNORED_DIR_NAMES: ReadonlySet<string> = new Set([
  SNAPSHOT_DIR_NAME,
  ".git",
  "node_modules",
  "dist",
  "build",
]);
const IGNORED_REL_PREFIXES: readonly string[] = ["server/bin", "server/obj"];
const IGNORED_REL_FILES: ReadonlySet<string> = new Set([
  ".grader/.last-report.json",
  ".grader/.attempt.json",
]);
const RUNTIME_DB_PATTERN = /\.(?:db|db-wal|db-shm|db-journal)$/i;
const WINDOWS_DRIVE_PREFIX = /^[A-Za-z]:/;

export interface WorkspaceWalkResult {
  trackedFiles: string[];
  runtimeDbFiles: string[];
  symlinks: string[];
}

export function isRuntimeDbFile(name: string): boolean {
  return RUNTIME_DB_PATTERN.test(name);
}

export function isSafeRelativeSnapshotPath(relPath: string): boolean {
  if (
    !relPath ||
    relPath.includes("\0") ||
    relPath.includes("\\") ||
    relPath.startsWith("/") ||
    WINDOWS_DRIVE_PREFIX.test(relPath)
  ) {
    return false;
  }

  const segments = relPath.split("/");
  if (
    segments.some(
      (segment) => segment.length === 0 || segment === "." || segment === "..",
    )
  ) {
    return false;
  }

  const first = segments[0];
  return first !== SNAPSHOT_DIR_NAME && first !== ".git";
}

export function resolveContainedPath(
  baseDir: string,
  posixRelPath: string,
): string | null {
  if (!isSafeRelativeSnapshotPath(posixRelPath)) {
    return null;
  }
  const resolvedBase = path.resolve(baseDir);
  const target = path.resolve(resolvedBase, ...posixRelPath.split("/"));
  const rel = path.relative(resolvedBase, target);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    return null;
  }
  return target;
}

function isIgnoredDir(name: string, posixRelPath: string): boolean {
  if (IGNORED_DIR_NAMES.has(name)) {
    return true;
  }
  return IGNORED_REL_PREFIXES.some(
    (prefix) =>
      posixRelPath === prefix || posixRelPath.startsWith(`${prefix}/`),
  );
}

export async function walkWorkspace(
  workspaceDir: string,
): Promise<WorkspaceWalkResult> {
  const trackedFiles: string[] = [];
  const runtimeDbFiles: string[] = [];
  const symlinks: string[] = [];

  async function visit(absDir: string, relPrefix: string): Promise<void> {
    const entries = await readdir(absDir, { withFileTypes: true });
    for (const entry of entries) {
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const absPath = path.join(absDir, entry.name);

      if (entry.isSymbolicLink()) {
        if (!isIgnoredDir(entry.name, relPath)) {
          symlinks.push(relPath);
        }
        continue;
      }

      if (entry.isDirectory()) {
        if (!isIgnoredDir(entry.name, relPath)) {
          await visit(absPath, relPath);
        }
        continue;
      }

      if (entry.isFile()) {
        if (IGNORED_REL_FILES.has(relPath)) {
          continue;
        }
        if (isRuntimeDbFile(entry.name)) {
          runtimeDbFiles.push(relPath);
        } else {
          trackedFiles.push(relPath);
        }
      }
    }
  }

  await visit(path.resolve(workspaceDir), "");
  trackedFiles.sort();
  runtimeDbFiles.sort();
  symlinks.sort();
  return { trackedFiles, runtimeDbFiles, symlinks };
}

export async function hashFileSha256(absPath: string): Promise<string> {
  const content = await readFile(absPath);
  return createHash("sha256").update(content).digest("hex");
}
