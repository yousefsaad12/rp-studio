import {
  buildImageRef,
  deriveStackProfile,
  type AssessmentManifest,
  type StackProfile,
} from "@rp-studio/shared";

import type { Command } from "commander";
import { DEFAULT_REGISTRY } from "../lib/constants.js";
import {
  formatManifestError,
  loadManifest,
  type LoadManifestFailure,
} from "../workspace/manifest.js";

export { DEFAULT_REGISTRY };

export interface InfoOptions {
  dir: string;
  registry?: string;
}

export interface InfoData {
  dir: string;
  manifestPath: string;
  profile: StackProfile;
  imageRef: string;
  manifest: AssessmentManifest;
}

export interface InfoSuccess {
  ok: true;
  data: InfoData;
}

export interface InfoManifestFailure {
  ok: false;
  stage: "manifest";
  failure: LoadManifestFailure;
}

export interface InfoRegistryFailure {
  ok: false;
  stage: "registry";
  message: string;
}

export type InfoFailure = InfoManifestFailure | InfoRegistryFailure;

export type InfoResult = InfoSuccess | InfoFailure;

export async function runInfo(options: InfoOptions): Promise<InfoResult> {
  const registry = options.registry ?? DEFAULT_REGISTRY;

  const manifestResult = await loadManifest(options.dir);

  if (!manifestResult.ok) {
    return {
      ok: false,
      stage: "manifest",
      failure: manifestResult,
    };
  }
  const { manifest, manifestPath, dir } = manifestResult;

  const profile = deriveStackProfile(manifest.stack);

  let imageRef: string;

  if (manifest.image) {
    imageRef = manifest.image;
  } else {
    try {
      imageRef = buildImageRef(manifest, registry);
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : "Invalid registry value";
      return {
        ok: false,
        stage: "registry",
        message,
      };
    }
  }

  return {
    ok: true,
    data: {
      dir,
      manifestPath,
      profile,
      imageRef,
      manifest,
    },
  };
}

export function formatScenarioInfo(data: InfoData): string {
  const { manifest, profile, imageRef } = data;
  const { stack, healthcheck, commands } = manifest;

  const lines: string[] = [
    `${manifest.title}`,
    `  Slug:       ${manifest.slug}`,
    `  Version:    ${manifest.version}`,
    `  Difficulty: ${manifest.difficulty}`,
    `  Timebox:    ${manifest.timeboxMinutes} min`,
    `  XP Reward:  ${manifest.xpReward}`,
    `  Image:      ${imageRef}`,
    "",
    "Stack:",
    `  Profile:    ${profile}`,
    `  Runtime:    ${stack.runtime}`,
    `  Framework:  ${stack.framework}`,
    `  ORM:        ${stack.orm}`,
    `  Database:   ${stack.database}`,
    `  Frontend:   ${stack.frontend}`,
    `  Tests:      ${stack.testRunner}`,
    "",
    "Healthcheck:",
    `  URL:        ${healthcheck.url}`,
    `  Interval:   ${healthcheck.intervalMs} ms`,
    `  Timeout:    ${healthcheck.timeoutMs} ms`,
    "",
    "Commands:",
  ];

  if (commands.setup) {
    lines.push(`  Setup:      ${commands.setup}`);
  }
  lines.push(`  Dev:        ${commands.dev}`);
  lines.push(`  Repro:      ${commands.repro}`);
  lines.push(`  Baseline:   ${commands.testBaseline}`);
  if (commands.testTask) {
    lines.push(`  Task Tests: ${commands.testTask}`);
  }

  return lines.join("\n");
}

interface RawInfoFlags {
  json: boolean;
  registry: string;
}

export function registerInfoCommand(program: Command): void {
  program
    .command("info")
    .description("Inspect an RP Studio scenario manifest (assessment.yaml)")
    .argument(
      "[dir]",
      "Path to a local scenario directory containing assessment.yaml",
      ".",
    )
    .option(
      "--json",
      "Print scenario metadata as formatted JSON instead of human-readable text",
      false,
    )
    .option(
      "--registry <url>",
      "Registry prefix used when computing imageRef (if manifest.image is omitted)",
      DEFAULT_REGISTRY,
    )
    .action(async (dir: string, flags: RawInfoFlags) => {
      const result = await runInfo({
        dir,
        registry: flags.registry,
      });

      if (!result.ok) {
        if (result.stage === "manifest") {
          console.error(formatManifestError(result.failure));
        } else {
          console.error(result.message);
        }
        process.exitCode = 1;
        return;
      }

      if (flags.json) {
        console.log(JSON.stringify(result.data, null, 2));
        return;
      }

      console.log(formatScenarioInfo(result.data));
    });
}
