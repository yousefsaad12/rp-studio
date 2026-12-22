import { Command } from "commander";

export const DEFAULT_REGISTRY = "ghcr.io/rp-studio";

export interface PackCommandOptions {
  dir: string;
  registry: string;
  dryRun: boolean;
  force: boolean;
  build: boolean;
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
}

function defaultPackHandler(options: PackCommandOptions): void {
  throw new Error(
    `pack handler not yet implemented (received dir="${options.dir}", registry="${options.registry}")`,
  );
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
    .action(async (dir: string, flags: RawPackFlags) => {
      await onPack({
        dir,
        registry: flags.registry,
        dryRun: flags.dryRun,
        force: flags.force,
        build: flags.build,
      });
    });

  return program;
}

