import type { AssessmentManifest } from "@rp-studio/shared";
import type { Command } from "commander";
import { defaultDockerClient, type DockerClient } from "../docker/client.js";
import {
  DEFAULT_APP_SERVICE,
  defaultComposeClient,
  type ComposeClient,
} from "../docker/compose.js";
import {
  validateHealthcheckUrl,
  waitForHealth,
  type WaitForHealthOptions,
  type WaitForHealthResult,
} from "../docker/health.js";
import {
  ensureComposeFile,
  ensureComposeReady,
} from "../docker/preflight.js";
import { createStageGuard, type StageGuard } from "../lib/stage.js";
import { formatManifestError, loadManifest } from "../workspace/manifest.js";

const DEFAULT_FRONTEND_URL = "http://localhost:5173";
const FAILURE_LOG_TAIL_LINES = 25;

export interface UpOptions {
  dir: string;
  build?: boolean;
  signal?: AbortSignal;
}

export type HealthPoller = (
  options: WaitForHealthOptions,
) => Promise<WaitForHealthResult>;

export interface UpDependencies {
  dockerClient?: Pick<DockerClient, "checkDaemon">;
  composeClient?: ComposeClient;
  waitForHealth?: HealthPoller;
}

export interface UpData {
  dir: string;
  manifest: AssessmentManifest;
  healthUrl: string;
  frontendUrl?: string;
  statusCode: number;
  attempts: number;
  elapsedMs: number;
}

export type UpFailureStage =
  | "manifest"
  | "compose-file"
  | "health-url"
  | "docker"
  | "compose"
  | "health";

export type UpResult =
  | { ok: true; data: UpData }
  | {
      ok: false;
      stage: UpFailureStage;
      cancelled?: boolean;
      logs?: string;
      message: string;
    };

const upStage: StageGuard<UpFailureStage> = createStageGuard();

async function buildHealthFailure(
  dir: string,
  health: Extract<WaitForHealthResult, { ok: false }>,
  composeClient: ComposeClient,
): Promise<Extract<UpResult, { ok: false }>> {
  if (health.kind === "cancelled") {
    return {
      ok: false,
      stage: "health",
      cancelled: true,
      message:
        "Startup healthcheck cancelled. Run 'rps down' to stop the container if it is still running.",
    };
  }

  const logResult = await composeClient.getServiceLogs(
    dir,
    DEFAULT_APP_SERVICE,
    FAILURE_LOG_TAIL_LINES,
  );
  const logs = logResult.ok && logResult.logs ? logResult.logs : undefined;

  return {
    ok: false,
    stage: "health",
    ...(logs !== undefined ? { logs } : {}),
    message: `${health.message} Inspect logs or run 'rps down' to stop the container.`,
  };
}

export async function runUp(
  options: UpOptions,
  deps: UpDependencies = {},
): Promise<UpResult> {
  const dockerClient = deps.dockerClient ?? defaultDockerClient;
  const composeClient = deps.composeClient ?? defaultComposeClient;
  const pollHealth = deps.waitForHealth ?? waitForHealth;

  try {
    const loaded = await loadManifest(options.dir);
    if (!loaded.ok) upStage.fail("manifest", formatManifestError(loaded));

    const { dir, manifest } = loaded;
    upStage.assertOk(await ensureComposeFile(dir), "compose-file");

    const validUrl = validateHealthcheckUrl(manifest.healthcheck.url);
    upStage.assertOk(validUrl, "health-url");

    upStage.assertOk(
      await ensureComposeReady(dockerClient, composeClient),
      "docker",
    );
    upStage.assertOk(
      await composeClient.up(dir, { build: Boolean(options.build) }),
      "compose",
    );

    const health = await pollHealth({
      url: validUrl.url,
      intervalMs: manifest.healthcheck.intervalMs,
      timeoutMs: manifest.healthcheck.timeoutMs,
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
      isAlive: async () => {
        const status = await composeClient.isServiceRunning(
          dir,
          DEFAULT_APP_SERVICE,
        );
        return status.ok ? status.running : true;
      },
    });
    if (!health.ok) {
      return buildHealthFailure(dir, health, composeClient);
    }

    return {
      ok: true,
      data: {
        dir,
        manifest,
        healthUrl: validUrl.url,
        ...(manifest.stack.frontend === "react-vite"
          ? { frontendUrl: DEFAULT_FRONTEND_URL }
          : {}),
        statusCode: health.statusCode,
        attempts: health.attempts,
        elapsedMs: health.elapsedMs,
      },
    };
  } catch (error: unknown) {
    if (upStage.isStageError(error)) {
      return {
        ok: false,
        stage: error.stage,
        ...(error.cancelled ? { cancelled: true } : {}),
        message: error.message,
      };
    }
    throw error;
  }
}

function formatElapsed(ms: number): string {
  return ms < 1_000 ? `${ms} ms` : `${(ms / 1_000).toFixed(1)}s`;
}

export function formatUpSuccess(data: UpData): string {
  const lines = [
    `Running: ${data.manifest.title}`,
    `  API Health: ${data.healthUrl} (${data.statusCode} OK in ${formatElapsed(data.elapsedMs)})`,
  ];
  if (data.frontendUrl) lines.push(`  React UI:   ${data.frontendUrl}`);
  lines.push("", "Next steps:", "  rps repro", "  rps diff", "  rps down");
  return lines.join("\n");
}

interface RawUpFlags {
  build: boolean;
}

export function registerUpCommand(program: Command): void {
  program
    .command("up")
    .description(
      "Start the scenario container and wait until its healthcheck endpoint is ready",
    )
    .argument("[dir]", "Path to a pulled scenario directory", ".")
    .option(
      "--build",
      "Rebuild the scenario Docker image before starting (default: use pulled image)",
      false,
    )
    .action(async (dir: string, flags: RawUpFlags) => {
      const controller = new AbortController();
      const onSigint = (): void => controller.abort();
      process.once("SIGINT", onSigint);

      try {
        const result = await runUp({
          dir,
          build: flags.build,
          signal: controller.signal,
        });

        if (!result.ok) {
          console.error(result.message);
          if (result.logs) {
            console.error("\n--- Recent container logs (app) ---");
            console.error(result.logs);
          }
          process.exitCode = 1;
          return;
        }

        console.log(formatUpSuccess(result.data));
      } finally {
        process.off("SIGINT", onSigint);
      }
    });
}
