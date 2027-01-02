import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runRepro } from "../../src/commands/repro.js";

const VALID_MANIFEST_YAML = `slug: clinic-appointment-hardening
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
  frontend: react-vite
  testRunner: "node:test"

healthcheck:
  url: "http://localhost:3001/api/health"
  intervalMs: 1000
  timeoutMs: 30000

commands:
  dev: "npm run dev"
  repro: "npm run repro"
  testBaseline: "npm run test:baseline"
`;

const tempDirs: string[] = [];

async function createScenarioDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-repro-cmd-"));
  tempDirs.push(dir);
  await writeFile(path.join(dir, "assessment.yaml"), VALID_MANIFEST_YAML, "utf8");
  await writeFile(
    path.join(dir, "docker-compose.yml"),
    "services:\n  app:\n    image: demo:1.0.0\n",
    "utf8",
  );
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("runRepro", () => {
  it("runs manifest.commands.repro inside the running app container", async () => {
    const dir = await createScenarioDir();
    const dockerClient = { checkDaemon: vi.fn().mockResolvedValue({ ok: true }) };
    const composeClient = {
      checkCompose: vi.fn().mockResolvedValue({ ok: true }),
      isServiceRunning: vi.fn().mockResolvedValue({ ok: true, running: true }),
      execService: vi.fn().mockResolvedValue({ ok: true }),
    };

    const result = await runRepro({ dir }, { dockerClient, composeClient });

    expect(result).toEqual({
      ok: true,
      data: { dir: path.resolve(dir), command: "npm run repro" },
    });
    expect(composeClient.execService).toHaveBeenCalledWith(
      path.resolve(dir),
      "app",
      "npm run repro",
    );
  });

  it("fails fast with not-running when the app container is stopped", async () => {
    const dir = await createScenarioDir();
    const dockerClient = { checkDaemon: vi.fn().mockResolvedValue({ ok: true }) };
    const composeClient = {
      checkCompose: vi.fn().mockResolvedValue({ ok: true }),
      isServiceRunning: vi.fn().mockResolvedValue({ ok: true, running: false }),
      execService: vi.fn(),
    };

    const result = await runRepro({ dir }, { dockerClient, composeClient });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.stage).toBe("not-running");
      expect(result.message).toContain("rps up");
    }
    expect(composeClient.execService).not.toHaveBeenCalled();
  });

  it("returns repro-failed with exact exitCode when the repro script reproduces the bug", async () => {
    const dir = await createScenarioDir();
    const dockerClient = { checkDaemon: vi.fn().mockResolvedValue({ ok: true }) };
    const composeClient = {
      checkCompose: vi.fn().mockResolvedValue({ ok: true }),
      isServiceRunning: vi.fn().mockResolvedValue({ ok: true, running: true }),
      execService: vi.fn().mockResolvedValue({
        ok: false,
        kind: "compose-failed",
        exitCode: 2,
        message: "Command inside 'app' container failed (exited with code 2).",
      }),
    };

    const result = await runRepro({ dir }, { dockerClient, composeClient });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.stage).toBe("repro-failed");
      expect(result.exitCode).toBe(2);
    }
  });

  it("maps Ctrl+C cancellation cleanly", async () => {
    const dir = await createScenarioDir();
    const dockerClient = { checkDaemon: vi.fn().mockResolvedValue({ ok: true }) };
    const composeClient = {
      checkCompose: vi.fn().mockResolvedValue({ ok: true }),
      isServiceRunning: vi.fn().mockResolvedValue({ ok: true, running: true }),
      execService: vi.fn().mockResolvedValue({
        ok: false,
        kind: "cancelled",
        message: "Command execution inside container was cancelled.",
      }),
    };

    const result = await runRepro({ dir }, { dockerClient, composeClient });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.stage).toBe("exec");
      expect(result.cancelled).toBe(true);
    }
  });
});
