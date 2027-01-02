import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { createTwoFilesPatch, FILE_HEADERS_ONLY } from "diff";
import { toErrorMessage } from "../lib/utils.js";
import {
  scanWorkspaceChanges,
  type LoadSnapshotFailureKind,
  type WorkspaceChanges,
} from "./snapshot.js";
import { resolveContainedPath } from "./walk.js";

export const MAX_DIFF_FILE_BYTES = 1024 * 1024;
const BINARY_PROBE_BYTES = 8_192;

export type FileDiffStatus = "added" | "modified" | "deleted";

export interface FileDiffEntry {
  path: string;
  status: FileDiffStatus;
  patch?: string;
  skippedReason?: "binary" | "too-large";
}

export interface WorkspaceDiffData {
  dir: string;
  changes: WorkspaceChanges;
  totalChanges: number;
  files: FileDiffEntry[];
}

export type ComputeWorkspaceDiffResult =
  | { ok: true; data: WorkspaceDiffData }
  | {
      ok: false;
      kind: LoadSnapshotFailureKind | "scan-error" | "diff-error";
      message: string;
    };

export interface ComputeDiffOptions {
  includePatches?: boolean;
  maxFileBytes?: number;
}

export function isBinaryBuffer(buf: Buffer): boolean {
  const limit = Math.min(buf.length, BINARY_PROBE_BYTES);
  for (let i = 0; i < limit; i += 1) {
    if (buf[i] === 0) {
      return true;
    }
  }
  return false;
}

type ReadGuardResult =
  | { ok: true; buffer: Buffer }
  | { ok: false; reason: "too-large" };

async function readBoundedFile(
  absPath: string,
  maxBytes: number,
): Promise<ReadGuardResult> {
  const info = await stat(absPath);
  if (info.size > maxBytes) {
    return { ok: false, reason: "too-large" };
  }
  return { ok: true, buffer: await readFile(absPath) };
}

async function buildFileDiffEntry(
  relPath: string,
  status: FileDiffStatus,
  workspaceDir: string,
  starterDir: string,
  maxFileBytes: number,
): Promise<FileDiffEntry> {
  const starterAbs =
    status === "added" ? null : resolveContainedPath(starterDir, relPath);
  const currentAbs =
    status === "deleted" ? null : resolveContainedPath(workspaceDir, relPath);

  let oldBuf: Buffer = Buffer.alloc(0);
  let newBuf: Buffer = Buffer.alloc(0);

  if (starterAbs !== null) {
    const readOld = await readBoundedFile(starterAbs, maxFileBytes);
    if (!readOld.ok) {
      return { path: relPath, status, skippedReason: readOld.reason };
    }
    oldBuf = readOld.buffer;
  }

  if (currentAbs !== null) {
    const readNew = await readBoundedFile(currentAbs, maxFileBytes);
    if (!readNew.ok) {
      return { path: relPath, status, skippedReason: readNew.reason };
    }
    newBuf = readNew.buffer;
  }

  if (isBinaryBuffer(oldBuf) || isBinaryBuffer(newBuf)) {
    return { path: relPath, status, skippedReason: "binary" };
  }

  const oldName = status === "added" ? "/dev/null" : `a/${relPath}`;
  const newName = status === "deleted" ? "/dev/null" : `b/${relPath}`;

  const patch = createTwoFilesPatch(
    oldName,
    newName,
    oldBuf.toString("utf8"),
    newBuf.toString("utf8"),
    undefined,
    undefined,
    {
      context: 3,
      headerOptions: FILE_HEADERS_ONLY,
    },
  ).trimEnd();

  return { path: relPath, status, patch };
}

export async function computeWorkspaceDiff(
  workspaceDir: string,
  options: ComputeDiffOptions = {},
): Promise<ComputeWorkspaceDiffResult> {
  const scanned = await scanWorkspaceChanges(workspaceDir);
  if (!scanned.ok) {
    return scanned;
  }

  const resolvedDir = path.resolve(workspaceDir);
  const includePatches = options.includePatches ?? true;
  const maxFileBytes = options.maxFileBytes ?? MAX_DIFF_FILE_BYTES;
  const { changes, starterDir } = scanned;

  const orderedEntries: Array<{ path: string; status: FileDiffStatus }> = [
    ...changes.added.map((p) => ({ path: p, status: "added" as const })),
    ...changes.modified.map((p) => ({ path: p, status: "modified" as const })),
    ...changes.deleted.map((p) => ({ path: p, status: "deleted" as const })),
  ].sort((a, b) => a.path.localeCompare(b.path));

  try {
    const files: FileDiffEntry[] = [];
    for (const item of orderedEntries) {
      if (!includePatches) {
        files.push({ path: item.path, status: item.status });
        continue;
      }
      files.push(
        await buildFileDiffEntry(
          item.path,
          item.status,
          resolvedDir,
          starterDir,
          maxFileBytes,
        ),
      );
    }

    return {
      ok: true,
      data: {
        dir: resolvedDir,
        changes,
        totalChanges: orderedEntries.length,
        files,
      },
    };
  } catch (error: unknown) {
    return {
      ok: false,
      kind: "diff-error",
      message: `Failed to compute workspace diff in '${resolvedDir}': ${toErrorMessage(error)}`,
    };
  }
}
