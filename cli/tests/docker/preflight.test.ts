import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ensureComposeFile,
  ensureComposeReady,
} from "../../src/docker/preflight.js";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-preflight-"));
  tempDirs.push(dir);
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

describe("ensureComposeFile", () => {
  it("succeeds when docker-compose.yml is a regular file", async () => {
    const dir = await createTempDir();
    const composePath = path.join(dir, "docker-compose.yml");
    await writeFile(composePath, "services: {}\n", "utf8");

    expect(await ensureComposeFile(dir)).toEqual({
      ok: true,
      dir: path.resolve(dir),
      composePath,
    });
  });

  it("returns missing-compose when docker-compose.yml does not exist", async () => {
    const dir = await createTempDir();
    const result = await ensureComposeFile(dir);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe("missing-compose");
    }
  });

  it("returns invalid-compose when docker-compose.yml is a directory", async () => {
    const dir = await createTempDir();
    await mkdir(path.join(dir, "docker-compose.yml"));

    const result = await ensureComposeFile(dir);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe("invalid-compose");
    }
  });
});

describe("ensureComposeReady", () => {
  it("passes when both Docker daemon and Compose v2 are available", async () => {
    const docker = { checkDaemon: vi.fn().mockResolvedValue({ ok: true }) };
    const compose = { checkCompose: vi.fn().mockResolvedValue({ ok: true }) };

    expect(await ensureComposeReady(docker, compose)).toEqual({ ok: true });
    expect(docker.checkDaemon).toHaveBeenCalledOnce();
    expect(compose.checkCompose).toHaveBeenCalledOnce();
  });

  it("stops before checkCompose if Docker daemon is unavailable", async () => {
    const docker = {
      checkDaemon: vi.fn().mockResolvedValue({
        ok: false,
        kind: "daemon-unavailable",
        message: "daemon down",
      }),
    };
    const compose = { checkCompose: vi.fn() };

    const result = await ensureComposeReady(docker, compose);
    expect(result).toEqual({
      ok: false,
      kind: "daemon-unavailable",
      message: "daemon down",
    });
    expect(compose.checkCompose).not.toHaveBeenCalled();
  });

  it("returns compose-unavailable when Docker is up but Compose v2 is missing", async () => {
    const docker = { checkDaemon: vi.fn().mockResolvedValue({ ok: true }) };
    const compose = {
      checkCompose: vi.fn().mockResolvedValue({
        ok: false,
        kind: "compose-unavailable",
        message: "no compose v2",
      }),
    };

    const result = await ensureComposeReady(docker, compose);
    expect(result).toEqual({
      ok: false,
      kind: "compose-unavailable",
      message: "no compose v2",
    });
  });
});
