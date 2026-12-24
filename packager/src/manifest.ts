import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  safeParseAssessmentYaml,
  type AssessmentManifest,
  type AssessmentParseIssue,
} from "@rp-studio/shared";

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

function getErrnoCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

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

  let yamlText: string;
  try {
    yamlText = await readFile(manifestPath, "utf8");
  } catch (error: unknown) {
    if (getErrnoCode(error) === "ENOENT") {
      return {
        ok: false,
        kind: "not-found",
        manifestPath,
        message: `Manifest not found at ${manifestPath}`,
      };
    }

    const detail = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      kind: "read-error",
      manifestPath,
      message: `Failed to read manifest at ${manifestPath}: ${detail}`,
    };
  }

  const parsed = safeParseAssessmentYaml(yamlText);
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
