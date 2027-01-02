import type { Command } from "commander";
import { defaultDockerClient, type DockerClient } from "../docker/client.js";
import {
  DEFAULT_APP_SERVICE,
  defaultComposeClient,
  type ComposeClient,
} from "../docker/compose.js";
import {
  ensureComposeFile,
  ensureComposeReady,
} from "../docker/preflight.js";
import { createStageGuard, type StageGuard } from "../lib/stage.js";
import { formatManifestError, loadManifest } from "../workspace/manifest.js";

export interface ReproOptions {
  dir: string;
}

export interface ReproDependencies {
  dockerClient?: Pick<DockerClient, "checkDaemon">;
  composeClient?: Pick<
    ComposeClient,
    "checkCompose" | "isServiceRunning" | "execService"
  >;
}

export interface ReproData {
  dir: string;
  command: string;
}

export type ReproFailureStage =
  | "manifest"
  | "compose-file"
  | "docker"
  | "not-running"
  | "exec"
  | "repro-failed";

export type ReproResult =
  | { ok: true; data: ReproData }
  | {
      ok: false;
      stage: ReproFailureStage;
      exitCode?: number;
      cancelled?: boolean;
      message: string;
    };

const reproStage: StageGuard<ReproFailureStage> = createStageGuard();

export async function runRepro(
  options: ReproOptions,
  deps: ReproDependencies = {},
): Promise<ReproResult> {
  const dockerClient = deps.dockerClient ?? defaultDockerClient;
  const composeClient = deps.composeClient ?? defaultComposeClient;

  try {
    const loaded = await loadManifest(options.dir);
    if (!loaded.ok) reproStage.fail("manifest", formatManifestError(loaded));

    const { dir, manifest } = loaded;
    reproStage.assertOk(await ensureComposeFile(dir), "compose-file");
    reproStage.assertOk(
      await ensureComposeReady(dockerClient, composeClient),
      "docker",
    );

    const status = await composeClient.isServiceRunning(
      dir,
      DEFAULT_APP_SERVICE,
    );
    reproStage.assertOk(status, "docker");
    if (!status.running) {
      reproStage.fail(
        "not-running",
        "Scenario container is not running. Start it first with 'rps up'.",
      );
    }

    const command = manifest.commands.repro;
    const execResult = await composeClient.execService(
      dir,
      DEFAULT_APP_SERVICE,
      command,
    );
    if (!execResult.ok) {
      if (execResult.kind === "cancelled") {
        reproStage.fail("exec", "Reproduction run was cancelled.", {
          cancelled: true,
          ...(execResult.exitCode !== undefined
            ? { exitCode: execResult.exitCode }
            : {}),
        });
      }
      if (execResult.kind === "compose-failed") {
        reproStage.fail("repro-failed", execResult.message, {
          exitCode: execResult.exitCode ?? 1,
        });
      }
      reproStage.fail("exec", execResult.message);
    }

    return { ok: true, data: { dir, command } };
  } catch (error: unknown) {
    if (reproStage.isStageError(error)) {
      return {
        ok: false,
        stage: error.stage,
        ...(error.exitCode !== undefined ? { exitCode: error.exitCode } : {}),
        ...(error.cancelled ? { cancelled: true } : {}),
        message: error.message,
      };
    }
    throw error;
  }
}

export function registerReproCommand(program: Command): void {
  program
    .command("repro")
    .description(
      "Run the scenario's live reproduction script inside the running container",
    )
    .argument("[dir]", "Path to a pulled scenario directory", ".")
    .action(async (dir: string) => {
      const result = await runRepro({ dir });
      if (result.ok) return;

      if (result.stage === "repro-failed") {
        // Repro script already streamed its own failure output to the terminal.
        process.exitCode = result.exitCode ?? 1;
        return;
      }

      console.error(result.message);
      process.exitCode = 1;
    });
}
