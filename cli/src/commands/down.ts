import type { Command } from "commander";
import { defaultDockerClient, type DockerClient } from "../docker/client.js";
import {
  defaultComposeClient,
  type ComposeClient,
} from "../docker/compose.js";
import {
  ensureComposeFile,
  ensureComposeReady,
} from "../docker/preflight.js";
import { createStageGuard, type StageGuard } from "../lib/stage.js";

export interface DownOptions {
  dir: string;
  volumes?: boolean;
}

export interface DownDependencies {
  dockerClient?: Pick<DockerClient, "checkDaemon">;
  composeClient?: Pick<ComposeClient, "checkCompose" | "down">;
}

export interface DownData {
  dir: string;
  removedVolumes: boolean;
}

export type DownFailureStage = "compose-file" | "docker" | "compose";

export type DownResult =
  | { ok: true; data: DownData }
  | { ok: false; stage: DownFailureStage; message: string };

const downStage: StageGuard<DownFailureStage> = createStageGuard();

export async function runDown(
  options: DownOptions,
  deps: DownDependencies = {},
): Promise<DownResult> {
  const dockerClient = deps.dockerClient ?? defaultDockerClient;
  const composeClient = deps.composeClient ?? defaultComposeClient;
  const volumes = Boolean(options.volumes);

  try {
    const composeFile = await ensureComposeFile(options.dir);
    downStage.assertOk(composeFile, "compose-file");

    downStage.assertOk(
      await ensureComposeReady(dockerClient, composeClient),
      "docker",
    );
    downStage.assertOk(
      await composeClient.down(composeFile.dir, { volumes }),
      "compose",
    );

    return {
      ok: true,
      data: { dir: composeFile.dir, removedVolumes: volumes },
    };
  } catch (error: unknown) {
    if (downStage.isStageError(error)) {
      return { ok: false, stage: error.stage, message: error.message };
    }
    throw error;
  }
}

export function formatDownSuccess(data: DownData): string {
  return data.removedVolumes
    ? "Stopped scenario, removed containers, and wiped anonymous volumes."
    : "Stopped scenario and removed containers.";
}

interface RawDownFlags {
  volumes: boolean;
}

export function registerDownCommand(program: Command): void {
  program
    .command("down")
    .description("Stop the scenario container and remove orphaned containers")
    .argument("[dir]", "Path to a pulled scenario directory", ".")
    .option(
      "-v, --volumes",
      "Also remove anonymous volumes (such as /app/node_modules)",
      false,
    )
    .action(async (dir: string, flags: RawDownFlags) => {
      const result = await runDown({ dir, volumes: flags.volumes });
      if (!result.ok) {
        console.error(result.message);
        process.exitCode = 1;
        return;
      }

      console.log(formatDownSuccess(result.data));
    });
}
