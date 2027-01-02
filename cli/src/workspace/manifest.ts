import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  safeParseAssessmentYaml,
  type AssessmentManifest,
  type AssessmentParseIssue,
} from "@rp-studio/shared";
import { getErrnoCode, toErrorMessage } from "../lib/utils.js";

export const MANIFEST_FILENAME = "assessment.yaml";

export type LoadManifestFailureKind =
  | "not-found"
  | "read-error"
  | "invalid-manifest";

export interface LoadManifestSuccess {
  ok: true;
  dir: string;
  manifestPath: string;
  manifest: AssessmentManifest;
}

export interface LoadManifestFailure {
  ok: false;
  kind: LoadManifestFailureKind;
  manifestPath: string;
  message: string;
  issues?: readonly AssessmentParseIssue[];
}

export type LoadManifestResult = LoadManifestSuccess | LoadManifestFailure;

export function formatManifestError(failure: LoadManifestFailure): string {
  if (failure.kind === "invalid-manifest" && failure.issues?.length) {
    const details = failure.issues
      .map((issue) => `  - ${issue.path || "(root)"}: ${issue.message}`)
      .join("\n");
    return `${failure.message}\n${details}`;
  }

  return failure.message;
}

export async function loadManifest(dir: string): Promise<LoadManifestResult> {
  const resolvedDir = path.resolve(dir);
  const manifestPath = path.join(resolvedDir, MANIFEST_FILENAME);

  let manifestText: string;
  try {
    manifestText = await readFile(manifestPath, "utf8");
  } catch (error: unknown) {
    if (getErrnoCode(error) === "ENOENT") {
      return {
        ok: false,
        kind: "not-found",
        manifestPath,
        message: `Manifest not found at ${manifestPath}`,
      };
    }

    return {
      ok: false,
      kind: "read-error",
      manifestPath,
      message: `Failed to read manifest at ${manifestPath}: ${toErrorMessage(error)}`,
    };
  }

  const parsed = safeParseAssessmentYaml(manifestText);
  if (!parsed.ok) {
    return {
      ok: false,
      kind: "invalid-manifest",
      manifestPath,
      message: `Invalid assessment manifest at ${manifestPath}:`,
      issues: parsed.issues,
    };
  }

  return {
    ok: true,
    dir: resolvedDir,
    manifestPath,
    manifest: parsed.data,
  };
}
