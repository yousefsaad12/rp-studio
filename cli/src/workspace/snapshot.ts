import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { getErrnoCode, toErrorMessage } from "../lib/utils.js";
import {
  hashFileSha256,
  isSafeRelativeSnapshotPath,
  resolveContainedPath,
  SNAPSHOT_DIR_NAME,
  SNAPSHOT_FILE_NAME,
  SNAPSHOT_SCHEMA_VERSION,
  STARTER_DIR_NAME,
  walkWorkspace,
} from "./walk.js";

export {
  isRuntimeDbFile,
  isSafeRelativeSnapshotPath,
  SNAPSHOT_DIR_NAME,
  SNAPSHOT_FILE_NAME,
  SNAPSHOT_SCHEMA_VERSION,
  STARTER_DIR_NAME,
} from "./walk.js";

const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;

export interface StarterSnapshot {
  schemaVersion: 1;
  createdAt: string;
  files: Record<string, string>;
}

export interface WorkspaceChanges {
  added: string[];
  modified: string[];
  deleted: string[];
}

export type SaveSnapshotResult =
  | { ok: true; fileCount: number; snapshotPath: string }
  | { ok: false; message: string };

export type LoadSnapshotFailureKind =
  | "not-found"
  | "invalid-snapshot"
  | "read-error";

export type LoadSnapshotResult =
  | {
      ok: true;
      snapshot: StarterSnapshot;
      snapshotDir: string;
      starterDir: string;
    }
  | { ok: false; kind: LoadSnapshotFailureKind; message: string };

export type ScanWorkspaceChangesResult =
  | {
      ok: true;
      changes: WorkspaceChanges;
      snapshot: StarterSnapshot;
      starterDir: string;
    }
  | { ok: false; kind: LoadSnapshotFailureKind | "scan-error"; message: string };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseStarterSnapshot(raw: unknown): StarterSnapshot | null {
  if (!isPlainRecord(raw)) return null;
  if (raw.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) return null;
  if (typeof raw.createdAt !== "string" || !raw.createdAt.trim()) return null;
  if (!isPlainRecord(raw.files)) return null;

  const files: Record<string, string> = {};
  for (const [relPath, hash] of Object.entries(raw.files)) {
    if (!isSafeRelativeSnapshotPath(relPath)) return null;
    if (typeof hash !== "string" || !SHA256_HEX_PATTERN.test(hash)) return null;
    files[relPath] = hash;
  }

  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    createdAt: raw.createdAt,
    files,
  };
}

export async function saveStarterSnapshot(
  workspaceDir: string,
): Promise<SaveSnapshotResult> {
  const root = path.resolve(workspaceDir);
  const snapshotDir = path.join(root, SNAPSHOT_DIR_NAME);
  const starterDir = path.join(snapshotDir, STARTER_DIR_NAME);
  const snapshotPath = path.join(snapshotDir, SNAPSHOT_FILE_NAME);

  try {
    const { trackedFiles } = await walkWorkspace(root);
    await rm(starterDir, { recursive: true, force: true });
    await mkdir(starterDir, { recursive: true });

    const files: Record<string, string> = {};
    for (const relPath of trackedFiles) {
      const srcPath = resolveContainedPath(root, relPath);
      const dstPath = resolveContainedPath(starterDir, relPath);
      if (srcPath === null || dstPath === null) {
        return {
          ok: false,
          message: `Refusing unsafe workspace path ${JSON.stringify(relPath)} while saving snapshot.`,
        };
      }

      await mkdir(path.dirname(dstPath), { recursive: true });
      await copyFile(srcPath, dstPath);
      files[relPath] = await hashFileSha256(srcPath);
    }

    const snapshot: StarterSnapshot = {
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      createdAt: new Date().toISOString(),
      files,
    };

    await writeFile(
      snapshotPath,
      `${JSON.stringify(snapshot, null, 2)}\n`,
      "utf8",
    );

    return { ok: true, fileCount: trackedFiles.length, snapshotPath };
  } catch (error: unknown) {
    return {
      ok: false,
      message: `Failed to save starter snapshot in '${root}': ${toErrorMessage(error)}`,
    };
  }
}

export async function loadStarterSnapshot(
  workspaceDir: string,
): Promise<LoadSnapshotResult> {
  const root = path.resolve(workspaceDir);
  const snapshotDir = path.join(root, SNAPSHOT_DIR_NAME);
  const starterDir = path.join(snapshotDir, STARTER_DIR_NAME);
  const snapshotPath = path.join(snapshotDir, SNAPSHOT_FILE_NAME);

  let rawText: string;
  try {
    rawText = await readFile(snapshotPath, "utf8");
  } catch (error: unknown) {
    if (getErrnoCode(error) === "ENOENT") {
      return {
        ok: false,
        kind: "not-found",
        message: `No starter snapshot found at '${snapshotPath}'. Make sure you are inside a workspace created with 'rps pull'.`,
      };
    }
    return {
      ok: false,
      kind: "read-error",
      message: `Failed to read starter snapshot at '${snapshotPath}': ${toErrorMessage(error)}`,
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch (error: unknown) {
    return {
      ok: false,
      kind: "invalid-snapshot",
      message: `Corrupt starter snapshot JSON at '${snapshotPath}': ${toErrorMessage(error)}`,
    };
  }

  const snapshot = parseStarterSnapshot(parsedJson);
  if (snapshot === null) {
    return {
      ok: false,
      kind: "invalid-snapshot",
      message: `Invalid or unsafe starter snapshot metadata at '${snapshotPath}'.`,
    };
  }

  return { ok: true, snapshot, snapshotDir, starterDir };
}

export async function scanWorkspaceChanges(
  workspaceDir: string,
): Promise<ScanWorkspaceChangesResult> {
  const loaded = await loadStarterSnapshot(workspaceDir);
  if (!loaded.ok) {
    return loaded;
  }

  const root = path.resolve(workspaceDir);
  try {
    const { trackedFiles } = await walkWorkspace(root);
    const currentSet = new Set(trackedFiles);
    const snapshotFiles = loaded.snapshot.files;

    const added: string[] = [];
    const modified: string[] = [];
    const deleted: string[] = [];

    for (const relPath of trackedFiles) {
      if (!Object.prototype.hasOwnProperty.call(snapshotFiles, relPath)) {
        added.push(relPath);
        continue;
      }

      const absPath = resolveContainedPath(root, relPath);
      if (absPath === null) continue;
      const currentHash = await hashFileSha256(absPath);
      if (currentHash !== snapshotFiles[relPath]) {
        modified.push(relPath);
      }
    }

    for (const relPath of Object.keys(snapshotFiles).sort()) {
      if (!currentSet.has(relPath)) {
        deleted.push(relPath);
      }
    }

    return {
      ok: true,
      changes: { added, modified, deleted },
      snapshot: loaded.snapshot,
      starterDir: loaded.starterDir,
    };
  } catch (error: unknown) {
    return {
      ok: false,
      kind: "scan-error",
      message: `Failed to scan workspace '${root}': ${toErrorMessage(error)}`,
    };
  }
}
