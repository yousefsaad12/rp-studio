import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatDownSuccess, runDown } from "../../src/commands/down.js";

const tempDirs: string[] = [];

async function createComposeDir(withCompose = true): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-down-cmd-"));
  tempDirs.push(dir);
  if (withCompose) {
    await writeFile(
      path.join(dir, "docker-compose.yml"),
      "services:\n  app:\n    image: demo:1.0.0\n",
      "utf8",
    );
  }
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

describe("runDown & formatDownSuccess", () => {
  it("stops containers even when assessment.yaml is missing or broken", async () => {
    const dir = await createComposeDir();
    const dockerClient = { checkDaemon: vi.fn().mockResolvedValue({ ok: true }) };
    const composeClient = {
      checkCompose: vi.fn().mockResolvedValue({ ok: true }),
      down: vi.fn().mockResolvedValue({ ok: true }),
    };

    const result = await runDown({ dir }, { dockerClient, composeClient });

    expect(result).toEqual({
      ok: true,
      data: { dir: path.resolve(dir), removedVolumes: false },
    });
    expect(composeClient.down).toHaveBeenCalledWith(path.resolve(dir), {
      volumes: false,
    });
    if (result.ok) {
      expect(formatDownSuccess(result.data)).toBe(
        "Stopped scenario and removed containers.",
      );
    }
  });

  it("forwards --volumes flag cleanly", async () => {
    const dir = await createComposeDir();
    const dockerClient = { checkDaemon: vi.fn().mockResolvedValue({ ok: true }) };
    const composeClient = {
      checkCompose: vi.fn().mockResolvedValue({ ok: true }),
      down: vi.fn().mockResolvedValue({ ok: true }),
    };

    const result = await runDown(
      { dir, volumes: true },
      { dockerClient, composeClient },
    );

    expect(result.ok).toBe(true);
    expect(composeClient.down).toHaveBeenCalledWith(path.resolve(dir), {
      volumes: true,
    });
    if (result.ok) {
      expect(formatDownSuccess(result.data)).toContain("wiped anonymous volumes");
    }
  });

  it("fails at compose-file stage when docker-compose.yml is missing", async () => {
    const dir = await createComposeDir(false);
    const dockerClient = { checkDaemon: vi.fn() };
    const composeClient = {
      checkCompose: vi.fn(),
      down: vi.fn(),
    };

    const result = await runDown({ dir }, { dockerClient, composeClient });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.stage).toBe("compose-file");
    }
    expect(dockerClient.checkDaemon).not.toHaveBeenCalled();
  });

  it("fails at docker stage when daemon is unreachable", async () => {
    const dir = await createComposeDir();
    const dockerClient = {
      checkDaemon: vi.fn().mockResolvedValue({
        ok: false,
        kind: "daemon-unavailable",
        message: "Docker daemon is not reachable.",
      }),
    };
    const composeClient = {
      checkCompose: vi.fn(),
      down: vi.fn(),
    };

    const result = await runDown({ dir }, { dockerClient, composeClient });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.stage).toBe("docker");
    }
    expect(composeClient.down).not.toHaveBeenCalled();
  });
});
