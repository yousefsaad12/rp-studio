import path from "node:path";
import type { AssessmentManifest, StackProfile } from "@rp-studio/shared";
import type { Command } from "commander";
import { DEFAULT_REGISTRY } from "../lib/constants.js";
import { defaultDockerClient, type DockerClient } from "../docker/client.js";
import {
  extractWorkspace,
  type ExtractProcessOptions,
  type ExtractWorkspaceResult,
} from "../docker/extract.js";
import {
  createRegistryScenarioFetcher,
  DEFAULT_SCENARIO_VERSION,
  VALID_STACK_PROFILES,
  type ScenarioFetcher,
} from "../workspace/fetcher.js";
import { formatManifestError, loadManifest } from "../workspace/manifest.js";
import { saveStarterSnapshot } from "../workspace/snapshot.js";
import {
  StagingError,
  validateTargetDir,
  withSiblingStage,
} from "../workspace/staging.js";

export interface PullOptions {
  slug: string;
  stack: string;
  version?: string;
  dir?: string;
  registry?: string;
  noPull?: boolean;
  force?: boolean;
  cwd?: string;
}

export type WorkspaceExtractor = (
  imageRef: string,
  targetDir: string,
  options?: ExtractProcessOptions,
) => Promise<ExtractWorkspaceResult>;

export interface PullDependencies {
  fetcher?: ScenarioFetcher;
  dockerClient?: DockerClient;
  extractWorkspace?: WorkspaceExtractor;
}

export interface PullData {
  slug: string;
  stack: StackProfile;
  version: string;
  imageRef: string;
  targetDir: string;
  fileCount: number;
  totalBytes: number;
  pulled: boolean;
  manifest: AssessmentManifest;
}

export type PullFailureStage =
  | "resolve"
  | "target-dir"
  | "docker"
  | "extract"
  | "manifest"
  | "snapshot";

export type PullResult =
  | { ok: true; data: PullData }
  | { ok: false; stage: PullFailureStage; message: string };

class PullStageError extends Error {
  readonly stage: PullFailureStage;

  constructor(stage: PullFailureStage, message: string) {
    super(message);
    this.name = "PullStageError";
    this.stage = stage;
  }
}

function assertOk(
  result: { ok: true } | { ok: false; message: string },
  stage: PullFailureStage,
): asserts result is { ok: true } {
  if (!result.ok) {
    throw new PullStageError(stage, result.message);
  }
}

async function ensureImageReady(
  dockerClient: DockerClient,
  imageRef: string,
  shouldPull: boolean,
): Promise<void> {
  assertOk(await dockerClient.checkDaemon(), "docker");

  if (shouldPull) {
    assertOk(await dockerClient.pullImage(imageRef), "docker");
    return;
  }

  const imageCheck = await dockerClient.imageExists(imageRef);
  assertOk(imageCheck, "docker");
  if (!imageCheck.exists) {
    throw new PullStageError(
      "docker",
      `Docker image '${imageRef}' was not found locally (--no-pull). Run without --no-pull to download it, or build the image locally first.`,
    );
  }
}

async function verifyExtractedManifest(
  stageDir: string,
): Promise<AssessmentManifest> {
  const result = await loadManifest(stageDir);
  if (!result.ok) {
    throw new PullStageError(
      "manifest",
      `Extracted workspace failed manifest verification:\n${formatManifestError(result)}`,
    );
  }
  return result.manifest;
}

export async function runPull(
  options: PullOptions,
  deps: PullDependencies = {},
): Promise<PullResult> {
  const fetcher = deps.fetcher ?? createRegistryScenarioFetcher();
  const dockerClient = deps.dockerClient ?? defaultDockerClient;
  const extractFn = deps.extractWorkspace ?? extractWorkspace;
  const shouldPull = !options.noPull;

  try {
    const resolved = await fetcher.resolve({
      slug: options.slug,
      stack: options.stack,
      ...(options.version !== undefined ? { version: options.version } : {}),
      ...(options.registry !== undefined ? { registry: options.registry } : {}),
    });
    assertOk(resolved, "resolve");

    const target = await validateTargetDir(
      options.dir ?? resolved.scenario.slug,
      {
        force: Boolean(options.force),
        ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
      },
    );
    assertOk(target, "target-dir");

    await ensureImageReady(dockerClient, resolved.scenario.imageRef, shouldPull);

    const { extracted, manifest } = await withSiblingStage(
      target,
      async (stageDir) => {
        const extracted = await extractFn(resolved.scenario.imageRef, stageDir);
        assertOk(extracted, "extract");
        const manifest = await verifyExtractedManifest(stageDir);
        assertOk(await saveStarterSnapshot(stageDir), "snapshot");
        return { extracted, manifest };
      },
    );

    return {
      ok: true,
      data: {
        slug: resolved.scenario.slug,
        stack: resolved.scenario.stack,
        version: resolved.scenario.version,
        imageRef: resolved.scenario.imageRef,
        targetDir: target.targetDir,
        fileCount: extracted.fileCount,
        totalBytes: extracted.totalBytes,
        pulled: shouldPull,
        manifest,
      },
    };
  } catch (error: unknown) {
    if (error instanceof PullStageError) {
      return { ok: false, stage: error.stage, message: error.message };
    }
    if (error instanceof StagingError) {
      return { ok: false, stage: "target-dir", message: error.message };
    }
    throw error;
  }
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatPullSuccess(
  data: PullData,
  cwd: string = process.cwd(),
): string {
  const relDir = path.relative(path.resolve(cwd), data.targetDir);
  const displayDir =
    relDir && !relDir.startsWith("..") && !path.isAbsolute(relDir)
      ? relDir
      : data.targetDir;

  return [
    `Pulled: ${data.manifest.title}`,
    `  Slug:       ${data.slug}`,
    `  Stack:      ${data.stack}`,
    `  Version:    ${data.version}`,
    `  Image:      ${data.imageRef}${data.pulled ? "" : " (local)"}`,
    `  Extracted:  ${data.fileCount} files (${formatByteSize(data.totalBytes)})`,
    `  Directory:  ${data.targetDir}`,
    "",
    "Next steps:",
    `  cd ${displayDir}`,
    "  rps info .",
  ].join("\n");
}

interface PullCliFlags {
  stack: string;
  version?: string;
  dir?: string;
  registry?: string;
  pull: boolean;
  force?: boolean;
}

export function registerPullCommand(program: Command): void {
  program
    .command("pull")
    .description(
      "Pull a scenario image and extract its clean starter workspace",
    )
    .argument("<slug>", "Scenario slug (e.g. clinic-appointment-hardening)")
    .requiredOption(
      "--stack <stack>",
      `Backend stack profile (${VALID_STACK_PROFILES.join(", ")})`,
    )
    .option(
      "--version <semver>",
      `Scenario semver version (default: ${DEFAULT_SCENARIO_VERSION})`,
    )
    .option("--dir <path>", "Target directory (default: ./<slug>)")
    .option(
      "--registry <url>",
      `Container registry prefix (default: ${DEFAULT_REGISTRY})`,
    )
    .option("--no-pull", "Skip docker pull and use a locally cached image")
    .option("--force", "Overwrite a non-empty target directory")
    .action(async (slug: string, opts: PullCliFlags) => {
      const result = await runPull({
        slug,
        stack: opts.stack,
        ...(opts.version !== undefined ? { version: opts.version } : {}),
        ...(opts.dir !== undefined ? { dir: opts.dir } : {}),
        ...(opts.registry !== undefined ? { registry: opts.registry } : {}),
        noPull: opts.pull === false,
        force: Boolean(opts.force),
      });

      if (!result.ok) {
        console.error(result.message);
        process.exitCode = 1;
        return;
      }

      console.log(formatPullSuccess(result.data));
    });
}
