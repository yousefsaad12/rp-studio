import { access, writeFile } from "node:fs/promises";
import path from "node:path";
import type { GeneratedTemplates } from "./templates/types.js";

export const STAMPED_FILENAMES = [
  "Dockerfile",
  ".dockerignore",
  "docker-compose.yml",
] as const;

export type StampedFilename = (typeof STAMPED_FILENAMES)[number];

export interface StampOptions {
  dryRun: boolean;
  force: boolean;
}

export type StampTemplatesFailureKind = "files-exist" | "write-error";

export interface StampTemplatesSuccess {
  ok: true;
  dir: string;
  dryRun: boolean;
  writtenFiles: readonly StampedFilename[];
  existingFiles: readonly StampedFilename[];
}

export interface StampTemplatesFailure {
  ok: false;
  dir: string;
  kind: StampTemplatesFailureKind;
  existingFiles: readonly StampedFilename[];
  writtenFiles: readonly StampedFilename[];
  message: string;
}

export type StampTemplatesResult =
  | StampTemplatesSuccess
  | StampTemplatesFailure;

function getErrnoCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

export async function stampTemplates(
  dir: string,
  templates: GeneratedTemplates,
  options: StampOptions,
): Promise<StampTemplatesResult> {
  const resolvedDir = path.resolve(dir);

  const targets: readonly { name: StampedFilename; content: string }[] = [
    { name: "Dockerfile", content: templates.dockerfile },
    { name: ".dockerignore", content: templates.dockerignore },
    { name: "docker-compose.yml", content: templates.dockerCompose },
  ];

  const existingFiles: StampedFilename[] = [];
  for (const target of targets) {
    const filePath = path.join(resolvedDir, target.name);
    try {
      await access(filePath);
      existingFiles.push(target.name);
    } catch (error: unknown) {
      if (getErrnoCode(error) === "ENOENT") {
        continue;
      }

      const detail = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        dir: resolvedDir,
        kind: "write-error",
        existingFiles,
        writtenFiles: [],
        message: `Failed to inspect ${filePath}: ${detail}`,
      };
    }
  }

  if (options.dryRun) {
    return {
      ok: true,
      dir: resolvedDir,
      dryRun: true,
      writtenFiles: [],
      existingFiles,
    };
  }

  if (!options.force && existingFiles.length > 0) {
    return {
      ok: false,
      dir: resolvedDir,
      kind: "files-exist",
      existingFiles,
      writtenFiles: [],
      message: `Refusing to overwrite existing file(s) in ${resolvedDir}: ${existingFiles.join(", ")}. Re-run with --force to overwrite.`,
    };
  }

  const writtenFiles: StampedFilename[] = [];
  const flag = options.force ? "w" : "wx";

  for (const target of targets) {
    const filePath = path.join(resolvedDir, target.name);
    try {
      await writeFile(filePath, target.content, { encoding: "utf8", flag });
      writtenFiles.push(target.name);
    } catch (error: unknown) {
      if (getErrnoCode(error) === "EEXIST") {
        const collided = existingFiles.includes(target.name)
          ? existingFiles
          : [...existingFiles, target.name];
        return {
          ok: false,
          dir: resolvedDir,
          kind: "files-exist",
          existingFiles: collided,
          writtenFiles,
          message: `Refusing to overwrite existing file ${filePath}. Re-run with --force to overwrite.`,
        };
      }

      const detail = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        dir: resolvedDir,
        kind: "write-error",
        existingFiles,
        writtenFiles,
        message: `Failed to write ${filePath}: ${detail}`,
      };
    }
  }

  return {
    ok: true,
    dir: resolvedDir,
    dryRun: false,
    writtenFiles,
    existingFiles,
  };
}
