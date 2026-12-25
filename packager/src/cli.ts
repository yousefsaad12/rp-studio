import { Command } from "commander";
import { formatManifestError } from "./manifest.js";
import { runPack } from "./pack.js";
import { STAMPED_FILENAMES } from "./stamper.js";

export const DEFAULT_REGISTRY = "ghcr.io/rp-studio";

export interface PackCommandOptions {
  dir: string;
  registry: string;
  dryRun: boolean;
  force: boolean;
  build: boolean;
  push: boolean;
}

export type PackHandler = (options: PackCommandOptions) => void | Promise<void>;

export interface CreateProgramOptions {
  onPack?: PackHandler;
}

interface RawPackFlags {
  registry: string;
  dryRun: boolean;
  force: boolean;
  build: boolean;
  push: boolean;
}

async function defaultPackHandler(options: PackCommandOptions): Promise<void> {
  const result = await runPack({
    dir: options.dir,
    registry: options.registry,
    dryRun: options.dryRun,
    force: options.force,
    build: options.build,
    push: options.push,
  });

  if (!result.ok) {
    if (result.stage === "manifest") {
      console.error(formatManifestError(result.failure));
    } else {
      console.error(result.failure.message);
    }
    process.exitCode = 1;
    return;
  }

  if (result.dryRun) {
    console.log(`[dry-run] Validated manifest (${result.profile})`);
    console.log(`[dry-run] Planned image: ${result.imageRef}`);
    console.log(
      `[dry-run] Planned files in ${result.dir}: ${STAMPED_FILENAMES.join(", ")}`,
    );
    if (result.existingFiles.length > 0) {
      console.log(
        `[dry-run] Already existing: ${result.existingFiles.join(", ")} (re-run with --force to overwrite)`,
      );
    }
    if (options.push) {
      console.log(`[dry-run] Would push: ${result.imageRef}`);
    }
    return;
  }

  console.log(`Validated manifest (${result.profile}) -> ${result.imageRef}`);
  console.log(`Stamped ${result.writtenFiles.join(", ")} in ${result.dir}`);

  if (result.built) {
    console.log(`Built image ${result.imageRef}`);
  } else {
    console.log("Skipped docker build (--no-build).");
  }

  if (result.pushed) {
    console.log(`Pushed image ${result.imageRef}`);
  }
}

export function createProgram(options: CreateProgramOptions = {}): Command {
  const onPack = options.onPack ?? defaultPackHandler;

  const program = new Command();

  program
    .name("rp-studio-pack")
    .description(
      "Maintainer CLI for packaging RP Studio assessment scenarios into Docker images",
    )
    .version("0.1.0");

  program
    .command("pack")
    .description(
      "Validate assessment.yaml, stamp Docker files, and build the scenario Docker image",
    )
    .argument(
      "[dir]",
      "Path to a calibrated scenario directory containing assessment.yaml",
      ".",
    )
    .option(
      "--registry <url>",
      "Target container registry prefix passed to buildImageRef()",
      DEFAULT_REGISTRY,
    )
    .option(
      "--dry-run",
      "Validate manifest and print planned files and image ref without writing files or running Docker",
      false,
    )
    .option(
      "--force",
      "Overwrite existing Dockerfile, .dockerignore, or docker-compose.yml",
      false,
    )
    .option(
      "--no-build",
      "Stamp the Docker files only and skip docker build",
    )
    .option(
      "--push",
      "Push the built Docker image to the target registry",
      false,
    )
    .action(async (dir: string, flags: RawPackFlags) => {
      await onPack({
        dir,
        registry: flags.registry,
        dryRun: flags.dryRun,
        force: flags.force,
        build: flags.build,
        push: flags.push,
      });
    });

  return program;
}

