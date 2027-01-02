import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { getErrnoCode, toErrorMessage } from "../lib/utils.js";
import { hashFileSha256, SNAPSHOT_DIR_NAME } from "../workspace/walk.js";
import type { IntegrityCheckResult } from "./types.js";

export const GRADER_DIR_NAME = ".grader";
export const INTEGRITY_FILE_NAME = ".integrity.json";

const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;
const WINDOWS_DRIVE_PREFIX = /^[A-Za-z]:/;

interface ParsedIntegrityManifest {
  sealedAt?: string;
  blueprintContractHash?: string | null;
  files: Record<string, string>;
}

export function isSafeIntegrityPath(relPath: string): boolean {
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
  if (segments.some((s) => s.length === 0 || s === "." || s === "..")) {
    return false;
  }

  const first = segments[0];
  return first !== SNAPSHOT_DIR_NAME && first !== ".git";
}

function resolveContainedIntegrityPath(
  rootDir: string,
  posixRelPath: string,
): string | null {
  if (!isSafeIntegrityPath(posixRelPath)) return null;
  const resolvedRoot = path.resolve(rootDir);
  const target = path.resolve(resolvedRoot, ...posixRelPath.split("/"));
  const rel = path.relative(resolvedRoot, target);
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? target : null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseIntegrityManifest(raw: unknown): ParsedIntegrityManifest | null {
  if (!isPlainRecord(raw) || !isPlainRecord(raw.files)) return null;
  const entries = Object.entries(raw.files);
  if (entries.length === 0) return null;

  const files: Record<string, string> = {};
  for (const [relPath, hash] of entries) {
    if (!isSafeIntegrityPath(relPath)) return null;
    if (typeof hash !== "string" || !SHA256_HEX_PATTERN.test(hash)) return null;
    files[relPath] = hash;
  }

  if (raw.sealedAt !== undefined && typeof raw.sealedAt !== "string") {
    return null;
  }
  if (
    raw.blueprintContractHash !== undefined &&
    raw.blueprintContractHash !== null &&
    (typeof raw.blueprintContractHash !== "string" ||
      !SHA256_HEX_PATTERN.test(raw.blueprintContractHash))
  ) {
    return null;
  }

  return {
    ...(raw.sealedAt !== undefined ? { sealedAt: raw.sealedAt } : {}),
    ...(raw.blueprintContractHash !== undefined
      ? { blueprintContractHash: raw.blueprintContractHash }
      : {}),
    files,
  };
}

function canonicalizeJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeJson);
  if (!isPlainRecord(value)) return value;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    sorted[key] = canonicalizeJson(value[key]);
  }
  return sorted;
}

function hashBlueprintContract(rawBlueprint: Record<string, unknown>): string {
  const clone: Record<string, unknown> = { ...rawBlueprint };
  delete clone.stage;
  return createHash("sha256")
    .update(JSON.stringify(canonicalizeJson(clone)), "utf8")
    .digest("hex");
}

async function isRegularFile(absPath: string): Promise<boolean> {
  try {
    const stats = await lstat(absPath);
    return !stats.isSymbolicLink() && stats.isFile();
  } catch {
    return false;
  }
}

type ReadManifestResult =
  | { ok: true; manifest: ParsedIntegrityManifest }
  | Extract<IntegrityCheckResult, { ok: false }>;

async function readIntegrityManifest(root: string): Promise<ReadManifestResult> {
  const rel = `${GRADER_DIR_NAME}/${INTEGRITY_FILE_NAME}`;
  const abs = path.join(root, GRADER_DIR_NAME, INTEGRITY_FILE_NAME);

  let rawText: string;
  try {
    const stats = await lstat(abs);
    if (stats.isSymbolicLink() || !stats.isFile()) {
      return {
        ok: false,
        status: "invalid",
        tamperedFiles: [`${rel} (not a regular file)`],
        message: `Integrity manifest '${rel}' is not a regular file.`,
      };
    }
    rawText = await readFile(abs, "utf8");
  } catch (error: unknown) {
    if (getErrnoCode(error) === "ENOENT") {
      return {
        ok: false,
        status: "missing",
        tamperedFiles: [`${rel} (missing)`],
        message: `Missing sealed integrity manifest at '${abs}'. Cannot verify grading tests.`,
      };
    }
    return {
      ok: false,
      status: "invalid",
      tamperedFiles: [`${rel} (unreadable)`],
      message: `Failed to read integrity manifest '${abs}': ${toErrorMessage(error)}`,
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      status: "invalid",
      tamperedFiles: [`${rel} (corrupt JSON)`],
      message: `Corrupt JSON in integrity manifest '${abs}'.`,
    };
  }

  const manifest = parseIntegrityManifest(parsedJson);
  if (manifest === null) {
    return {
      ok: false,
      status: "invalid",
      tamperedFiles: [`${rel} (invalid schema or unsafe path)`],
      message: `Invalid or unsafe integrity manifest at '${abs}'.`,
    };
  }

  return { ok: true, manifest };
}

async function checkBlueprintContract(
  root: string,
  expectedHash: string,
): Promise<string | null> {
  const blueprintPath = path.join(root, "blueprint.json");
  if (!(await isRegularFile(blueprintPath))) return null;

  try {
    const parsed: unknown = JSON.parse(await readFile(blueprintPath, "utf8"));
    return isPlainRecord(parsed) && hashBlueprintContract(parsed) === expectedHash
      ? null
      : "blueprint.json (contract modified)";
  } catch {
    return "blueprint.json (corrupt JSON)";
  }
}

async function findTamperedFiles(
  root: string,
  files: Record<string, string>,
): Promise<string[]> {
  const tampered: string[] = [];
  const sorted = Object.entries(files).sort(([a], [b]) => a.localeCompare(b));

  for (const [relPath, expectedHash] of sorted) {
    const absPath = resolveContainedIntegrityPath(root, relPath);
    if (absPath === null || !(await isRegularFile(absPath))) {
      tampered.push(relPath);
      continue;
    }

    try {
      if ((await hashFileSha256(absPath)) !== expectedHash) {
        tampered.push(relPath);
      }
    } catch {
      tampered.push(relPath);
    }
  }

  return tampered;
}

export async function verifyIntegrity(
  workspaceDir: string,
): Promise<IntegrityCheckResult> {
  const root = path.resolve(workspaceDir);
  const loaded = await readIntegrityManifest(root);
  if (!loaded.ok) return loaded;

  const { manifest } = loaded;
  const tamperedFiles = await findTamperedFiles(root, manifest.files);

  if (manifest.blueprintContractHash) {
    const bpIssue = await checkBlueprintContract(
      root,
      manifest.blueprintContractHash,
    );
    if (bpIssue !== null) tamperedFiles.unshift(bpIssue);
  }

  if (tamperedFiles.length > 0) {
    return {
      ok: false,
      status: "tampered",
      tamperedFiles,
      message: `Sealed grading files were modified or missing: ${tamperedFiles.join(", ")}. Restore them (e.g. 'rps reset --yes') before grading.`,
    };
  }

  return {
    ok: true,
    status: "verified",
    checkedFiles: Object.keys(manifest.files).length,
    ...(manifest.sealedAt !== undefined ? { sealedAt: manifest.sealedAt } : {}),
  };
}
