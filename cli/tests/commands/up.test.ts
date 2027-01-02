import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatUpSuccess,
  runUp,
  type HealthPoller,
} from "../../src/commands/up.js";
import type { ComposeClient } from "../../src/docker/compose.js";

function makeManifestYaml(overrides: {
  healthUrl?: string;
  frontend?: string;
} = {}): string {
  return `slug: clinic-appointment-hardening
title: "MedSlot: Atomic Appointment Booking"
version: "1.0.0"
difficulty: mid
timeboxMinutes: 60
xpReward: 150

stack:
  runtime: node
  framework: express
  orm: prisma
  database: sqlite
  frontend: ${overrides.frontend ?? "react-vite"}
  testRunner: "node:test"

healthcheck:
  url: "${overrides.healthUrl ?? "http://localhost:3001/api/health"}"
  intervalMs: 1000
  timeoutMs: 30000

commands:
  dev: "npm run dev"
  repro: "npm run repro"
  testBaseline: "npm run test:baseline"
`;
}

const tempDirs: string[] = [];

async function createScenarioDir(opts: {
  yaml?: string;
  withCompose?: boolean;
} = {}): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-up-cmd-"));
  tempDirs.push(dir);
  await writeFile(
    path.join(dir, "assessment.yaml"),
    opts.yaml ?? makeManifestYaml(),
    "utf8",
  );
  if (opts.withCompose !== false) {
    await writeFile(
      path.join(dir, "docker-compose.yml"),
      "services:\n  app:\n    image: demo:1.0.0\n",
      "utf8",
    );
  }
  return dir;
}

function makeFakeComposeClient(
  overrides: Partial<ComposeClient> = {},
): ComposeClient {
  return {
    checkCompose: vi.fn().mockResolvedValue({ ok: true }),
    up: vi.fn().mockResolvedValue({ ok: true }),
    down: vi.fn().mockResolvedValue({ ok: true }),
    isServiceRunning: vi.fn().mockResolvedValue({ ok: true, running: true }),
    getServiceLogs: vi.fn().mockResolvedValue({ ok: true, logs: "" }),
    execService: vi.fn().mockResolvedValue({ ok: true }),
    runOneShot: vi.fn().mockResolvedValue({
      ok: true,
      exitCode: 0,
      stdout: "",
      stderr: "",
      timedOut: false,
    }),
    ...overrides,
  };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("runUp & formatUpSuccess", () => {
  it("preflights Docker, starts detached, polls health, and prints React UI URL", async () => {
    const dir = await createScenarioDir();
    const dockerClient = { checkDaemon: vi.fn().mockResolvedValue({ ok: true }) };
    const composeClient = makeFakeComposeClient();
    const waitForHealth = vi.fn<HealthPoller>().mockResolvedValue({
      ok: true,
      statusCode: 200,
      attempts: 3,
      elapsedMs: 2_400,
    });

    const result = await runUp(
      { dir },
      { dockerClient, composeClient, waitForHealth },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(composeClient.up).toHaveBeenCalledWith(path.resolve(dir), {
      build: false,
    });
    expect(result.data.frontendUrl).toBe("http://localhost:5173");

    const output = formatUpSuccess(result.data);
    expect(output).toContain("Running: MedSlot: Atomic Appointment Booking");
    expect(output).toContain("200 OK in 2.4s");
    expect(output).toContain("React UI:   http://localhost:5173");
  });

  it("rejects non-loopback healthcheck URL before touching Docker", async () => {
    const dir = await createScenarioDir({
      yaml: makeManifestYaml({
        healthUrl: "http://169.254.169.254/latest/meta-data/",
      }),
    });
    const dockerClient = { checkDaemon: vi.fn() };
    const composeClient = makeFakeComposeClient();

    const result = await runUp({ dir }, { dockerClient, composeClient });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.stage).toBe("health-url");
    }
    expect(dockerClient.checkDaemon).not.toHaveBeenCalled();
    expect(composeClient.up).not.toHaveBeenCalled();
  });

  it("fails cleanly when docker-compose.yml is missing", async () => {
    const dir = await createScenarioDir({ withCompose: false });
    const dockerClient = { checkDaemon: vi.fn() };
    const composeClient = makeFakeComposeClient();

    const result = await runUp({ dir }, { dockerClient, composeClient });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.stage).toBe("compose-file");
    }
    expect(composeClient.up).not.toHaveBeenCalled();
  });

  it("fetches tail container logs when healthcheck fails due to container crash or timeout", async () => {
    const dir = await createScenarioDir();
    const dockerClient = { checkDaemon: vi.fn().mockResolvedValue({ ok: true }) };
    const composeClient = makeFakeComposeClient({
      getServiceLogs: vi.fn().mockResolvedValue({
        ok: true,
        logs: "SyntaxError: Unexpected token in server/index.js",
      }),
    });
    const waitForHealth = vi.fn<HealthPoller>().mockResolvedValue({
      ok: false,
      kind: "container-exited",
      attempts: 2,
      elapsedMs: 1_200,
      message: "Scenario container stopped before healthcheck became healthy.",
    });

    const result = await runUp(
      { dir },
      { dockerClient, composeClient, waitForHealth },
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.stage).toBe("health");
      expect(result.logs).toContain("SyntaxError");
    }
    expect(composeClient.getServiceLogs).toHaveBeenCalledWith(
      path.resolve(dir),
      "app",
      25,
    );
  });

  it("handles healthcheck cancellation without fetching crash logs", async () => {
    const dir = await createScenarioDir();
    const dockerClient = { checkDaemon: vi.fn().mockResolvedValue({ ok: true }) };
    const composeClient = makeFakeComposeClient();
    const waitForHealth = vi.fn<HealthPoller>().mockResolvedValue({
      ok: false,
      kind: "cancelled",
      attempts: 1,
      elapsedMs: 300,
      message: "Healthcheck polling was cancelled.",
    });

    const result = await runUp(
      { dir },
      { dockerClient, composeClient, waitForHealth },
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.stage).toBe("health");
      expect(result.cancelled).toBe(true);
      expect(result.message).toContain("rps down");
    }
    expect(composeClient.getServiceLogs).not.toHaveBeenCalled();
  });
});
