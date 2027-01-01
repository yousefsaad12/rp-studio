import path from "node:path";
import { extract, type TarInput } from "tar";
import { toErrorMessage } from "../lib/utils.js";
import { summarizeStderr } from "./errors.js";

export const DEFAULT_MAX_EXTRACT_ENTRIES = 5_000;
export const DEFAULT_MAX_EXTRACT_BYTES = 100 * 1024 * 1024;

const ALLOWED_ENTRY_TYPES: ReadonlySet<string> = new Set([
  "File",
  "OldFile",
  "Directory",
]);
const FILE_ENTRY_TYPES: ReadonlySet<string> = new Set(["File", "OldFile"]);
const WINDOWS_DRIVE_PREFIX = /^[A-Za-z]:/;

export type ExtractFailureKind =
  | "invalid-image-ref"
  | "docker-not-installed"
  | "timeout"
  | "unsafe-archive"
  | "limit-exceeded"
  | "extract-failed";

export interface ExtractWorkspaceSuccess {
  ok: true;
  fileCount: number;
  totalBytes: number;
}

export interface ExtractWorkspaceFailure {
  ok: false;
  kind: ExtractFailureKind;
  exitCode?: number;
  message: string;
}

export type ExtractWorkspaceResult =
  | ExtractWorkspaceSuccess
  | ExtractWorkspaceFailure;

export interface ExtractLimits {
  maxEntries?: number;
  maxBytes?: number;
}

class ArchiveGuardError extends Error {
  readonly kind: "unsafe-archive" | "limit-exceeded";

  constructor(kind: "unsafe-archive" | "limit-exceeded", message: string) {
    super(message);
    this.name = "ArchiveGuardError";
    this.kind = kind;
  }
}

function assertSafeEntryPath(entryPath: string): void {
  if (!entryPath || entryPath.includes("\0")) {
    throw new ArchiveGuardError(
      "unsafe-archive",
      `Refusing unsafe archive entry path ${JSON.stringify(entryPath)}.`,
    );
  }

  const normalized = entryPath.replaceAll("\\", "/");
  if (
    normalized.startsWith("/") ||
    WINDOWS_DRIVE_PREFIX.test(normalized) ||
    normalized.split("/").includes("..")
  ) {
    throw new ArchiveGuardError(
      "unsafe-archive",
      `Refusing path traversal or absolute archive entry ${JSON.stringify(entryPath)}.`,
    );
  }
}

export async function extractTarStream(
  input: TarInput,
  targetDir: string,
  limits: ExtractLimits = {},
): Promise<ExtractWorkspaceResult> {
  const maxEntries = limits.maxEntries ?? DEFAULT_MAX_EXTRACT_ENTRIES;
  const maxBytes = limits.maxBytes ?? DEFAULT_MAX_EXTRACT_BYTES;
  const resolvedTargetDir = path.resolve(targetDir);

  let entryCount = 0;
  let fileCount = 0;
  let totalBytes = 0;

  try {
    await extract({
      cwd: resolvedTargetDir,
      input,
      strict: true,
      preservePaths: false,
      preserveOwner: false,
      onEntry(entry) {
        assertSafeEntryPath(entry.path);

        if (!ALLOWED_ENTRY_TYPES.has(entry.type)) {
          throw new ArchiveGuardError(
            "unsafe-archive",
            `Refusing unsupported archive entry type '${entry.type}' at ${JSON.stringify(entry.path)}.`,
          );
        }

        if (!Number.isFinite(entry.size) || entry.size < 0) {
          throw new ArchiveGuardError(
            "unsafe-archive",
            `Refusing invalid archive entry size at ${JSON.stringify(entry.path)}.`,
          );
        }

        entryCount += 1;
        if (entryCount > maxEntries) {
          throw new ArchiveGuardError(
            "limit-exceeded",
            `Archive exceeds maximum allowed entry count (${maxEntries}).`,
          );
        }

        if (FILE_ENTRY_TYPES.has(entry.type)) {
          fileCount += 1;
          totalBytes += entry.size;
          if (totalBytes > maxBytes) {
            throw new ArchiveGuardError(
              "limit-exceeded",
              `Archive exceeds maximum allowed extracted size (${maxBytes} bytes).`,
            );
          }
        }
      },
    });
  } catch (error: unknown) {
    if (error instanceof ArchiveGuardError) {
      return {
        ok: false,
        kind: error.kind,
        message: error.message,
      };
    }

    const detail = toErrorMessage(error);
    return {
      ok: false,
      kind: "extract-failed",
      message: `Failed to unpack workspace archive: ${summarizeStderr(detail) ?? "unknown error"}`,
    };
  }

  if (fileCount === 0) {
    return {
      ok: false,
      kind: "extract-failed",
      message: "Workspace archive contained no files to extract.",
    };
  }

  return {
    ok: true,
    fileCount,
    totalBytes,
  };
}
