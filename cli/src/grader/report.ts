import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { getErrnoCode, toErrorMessage } from "../lib/utils.js";
import { SNAPSHOT_DIR_NAME, SNAPSHOT_FILE_NAME } from "../workspace/walk.js";
import { GRADER_DIR_NAME } from "./integrity.js";
import { isPlainRecord, parseGraderReport } from "./report-parser.js";
import type { GraderReport } from "./types.js";

export const LAST_REPORT_FILENAME = ".last-report.json";
export const ATTEMPT_FILENAME = ".attempt.json";

export type SaveReportResult =
  | { ok: true; reportPath: string }
  | { ok: false; message: string };

export type LoadReportFailureKind =
  | "not-found"
  | "invalid-report"
  | "read-error";

export type LoadReportResult =
  | { ok: true; report: GraderReport; reportPath: string }
  | { ok: false; kind: LoadReportFailureKind; message: string };

async function assertRealDirectoryOrMissing(
  dirPath: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const stats = await lstat(dirPath);
    if (stats.isSymbolicLink() || !stats.isDirectory()) {
      return {
        ok: false,
        message: `Refusing non-directory or symlinked '${dirPath}'.`,
      };
    }
    return { ok: true };
  } catch (error: unknown) {
    if (getErrnoCode(error) === "ENOENT") return { ok: true };
    return {
      ok: false,
      message: `Failed to inspect '${dirPath}': ${toErrorMessage(error)}`,
    };
  }
}

async function readTimestampField(
  dirPath: string,
  fileName: string,
  field: string,
): Promise<number | null> {
  const dirCheck = await assertRealDirectoryOrMissing(dirPath);
  if (!dirCheck.ok) return null;

  const filePath = path.join(dirPath, fileName);
  try {
    const stats = await lstat(filePath);
    if (stats.isSymbolicLink() || !stats.isFile()) return null;
    const parsed: unknown = JSON.parse(await readFile(filePath, "utf8"));
    if (!isPlainRecord(parsed)) return null;
    const raw = parsed[field];
    if (typeof raw !== "string") return null;
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? ms : null;
  } catch {
    return null;
  }
}

export async function computeElapsedMinutes(
  workspaceDir: string,
  nowMs: number = Date.now(),
): Promise<number | null> {
  const root = path.resolve(workspaceDir);
  const startedMs =
    (await readTimestampField(
      path.join(root, GRADER_DIR_NAME),
      ATTEMPT_FILENAME,
      "startedAt",
    )) ??
    (await readTimestampField(
      path.join(root, SNAPSHOT_DIR_NAME),
      SNAPSHOT_FILE_NAME,
      "createdAt",
    ));

  if (startedMs === null) return null;
  const diffMin = Math.max(0, (nowMs - startedMs) / 60_000);
  return Math.round(diffMin * 10) / 10;
}

export async function saveLastReport(
  workspaceDir: string,
  report: GraderReport,
): Promise<SaveReportResult> {
  const root = path.resolve(workspaceDir);
  const graderDir = path.join(root, GRADER_DIR_NAME);
  const reportPath = path.join(graderDir, LAST_REPORT_FILENAME);
  const tempPath = path.join(graderDir, `.last-report-${randomUUID()}.tmp`);

  const dirCheck = await assertRealDirectoryOrMissing(graderDir);
  if (!dirCheck.ok) return dirCheck;

  try {
    await mkdir(graderDir, { recursive: true });
    await writeFile(tempPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    await rename(tempPath, reportPath);
    return { ok: true, reportPath };
  } catch (error: unknown) {
    await rm(tempPath, { force: true }).catch(() => {});
    return {
      ok: false,
      message: `Failed to persist grading report at '${reportPath}': ${toErrorMessage(error)}`,
    };
  }
}

export async function loadLastReport(
  workspaceDir: string,
): Promise<LoadReportResult> {
  const root = path.resolve(workspaceDir);
  const graderDir = path.join(root, GRADER_DIR_NAME);
  const reportPath = path.join(graderDir, LAST_REPORT_FILENAME);

  const dirCheck = await assertRealDirectoryOrMissing(graderDir);
  if (!dirCheck.ok) {
    return { ok: false, kind: "invalid-report", message: dirCheck.message };
  }

  let rawText: string;
  try {
    const stats = await lstat(reportPath);
    if (stats.isSymbolicLink() || !stats.isFile()) {
      return {
        ok: false,
        kind: "invalid-report",
        message: `Refusing non-regular file at '${reportPath}'.`,
      };
    }
    rawText = await readFile(reportPath, "utf8");
  } catch (error: unknown) {
    if (getErrnoCode(error) === "ENOENT") {
      return {
        ok: false,
        kind: "not-found",
        message: `No grading report found at '${reportPath}'. Run 'rps test' first.`,
      };
    }
    return {
      ok: false,
      kind: "read-error",
      message: `Failed to read grading report at '${reportPath}': ${toErrorMessage(error)}`,
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch (error: unknown) {
    return {
      ok: false,
      kind: "invalid-report",
      message: `Corrupt JSON in grading report at '${reportPath}': ${toErrorMessage(error)}`,
    };
  }

  const report = parseGraderReport(parsedJson);
  if (report === null) {
    return {
      ok: false,
      kind: "invalid-report",
      message: `Invalid grading report schema at '${reportPath}'. Re-run 'rps test' to regenerate it.`,
    };
  }

  return { ok: true, report, reportPath };
}

