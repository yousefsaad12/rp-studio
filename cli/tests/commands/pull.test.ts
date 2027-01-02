import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatPullSuccess,
  runPull,
  type WorkspaceExtractor,
} from "../../src/commands/pull.js";
import type { DockerClient } from "../../src/docker/client.js";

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

async function createTempCwd(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-pull-cmd-"));
  tempDirs.push(dir);
  return dir;
}

function createFakeDockerClient(
  overrides: Partial<DockerClient> = {},
): DockerClient {
  return {
    checkDaemon: vi.fn().mockResolvedValue({ ok: true }),
    imageExists: vi.fn().mockResolvedValue({ ok: true, exists: true }),
    pullImage: vi.fn().mockResolvedValue({ ok: true }),
    ...overrides,
  };
}

function createWritingExtractor(yamlContent = VALID_MANIFEST_YAML): WorkspaceExtractor {
  return vi.fn<WorkspaceExtractor>(async (_imageRef, stageDir) => {
    await writeFile(path.join(stageDir, "assessment.yaml"), yamlContent, "utf8");
    await writeFile(path.join(stageDir, "task.md"), "# Task\n", "utf8");
    return {
      ok: true,
      fileCount: 2,
      totalBytes: Buffer.byteLength(yamlContent) + 7,
    };
  });
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("runPull", () => {
  it("pulls, extracts via sibling staging, verifies manifest, and commits cleanly", async () => {
    const cwd = await createTempCwd();
    const dockerClient = createFakeDockerClient();
    const extractor = createWritingExtractor();

    const result = await runPull(
      {
        slug: "clinic-appointment-hardening",
        stack: "express",
        cwd,
      },
      { dockerClient, extractWorkspace: extractor },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const expectedDir = path.join(cwd, "clinic-appointment-hardening");
    expect(result.data.targetDir).toBe(expectedDir);
    expect(result.data.imageRef).toBe(
      "ghcr.io/rp-studio/clinic-appointment-hardening:express-1.0.0",
    );
    expect(result.data.pulled).toBe(true);
    expect(result.data.fileCount).toBe(2);
    expect(result.data.manifest.title).toBe(
      "MedSlot: Atomic Appointment Booking",
    );

    expect(dockerClient.checkDaemon).toHaveBeenCalledOnce();
    expect(dockerClient.pullImage).toHaveBeenCalledWith(result.data.imageRef);
    expect(dockerClient.imageExists).not.toHaveBeenCalled();

    // Only the final target directory exists (zero leftover staging dirs).
    expect(await readdir(cwd)).toEqual(["clinic-appointment-hardening"]);
    expect(
      await readFile(path.join(expectedDir, "task.md"), "utf8"),
    ).toBe("# Task\n");
    expect(
      await readFile(
        path.join(expectedDir, ".rp-studio", "starter", "task.md"),
        "utf8",
      ),
    ).toBe("# Task\n");

    const summary = formatPullSuccess(result.data, cwd);
    expect(summary).toContain("Pulled: MedSlot: Atomic Appointment Booking");
    expect(summary).toContain("cd clinic-appointment-hardening");
  });

  it("skips docker pull when --no-pull is set and checks imageExists instead", async () => {
    const cwd = await createTempCwd();
    const dockerClient = createFakeDockerClient({
      imageExists: vi.fn().mockResolvedValue({ ok: true, exists: true }),
    });
    const extractor = createWritingExtractor();

    const result = await runPull(
      {
        slug: "clinic-appointment-hardening",
        stack: "express",
        noPull: true,
        cwd,
      },
      { dockerClient, extractWorkspace: extractor },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.pulled).toBe(false);
    expect(dockerClient.pullImage).not.toHaveBeenCalled();
    expect(dockerClient.imageExists).toHaveBeenCalledOnce();
    expect(formatPullSuccess(result.data, cwd)).toContain("(local)");
  });

  it("fails cleanly with --no-pull when the image is not cached locally", async () => {
    const cwd = await createTempCwd();
    const dockerClient = createFakeDockerClient({
      imageExists: vi.fn().mockResolvedValue({ ok: true, exists: false }),
    });
    const extractor = createWritingExtractor();

    const result = await runPull(
      {
        slug: "clinic-appointment-hardening",
        stack: "express",
        noPull: true,
        cwd,
      },
      { dockerClient, extractWorkspace: extractor },
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.stage).toBe("docker");
      expect(result.message).toContain("--no-pull");
    }
    expect(extractor).not.toHaveBeenCalled();
    expect(await readdir(cwd)).toEqual([]);
  });

  it("fails closed on non-empty target dir without --force before calling Docker", async () => {
    const cwd = await createTempCwd();
    const targetDir = path.join(cwd, "clinic-appointment-hardening");
    await mkdir(targetDir);
    await writeFile(path.join(targetDir, "existing.txt"), "precious", "utf8");

    const dockerClient = createFakeDockerClient();
    const extractor = createWritingExtractor();

    const result = await runPull(
      {
        slug: "clinic-appointment-hardening",
        stack: "express",
        cwd,
      },
      { dockerClient, extractWorkspace: extractor },
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.stage).toBe("target-dir");
      expect(result.message).toContain("--force");
    }
    expect(dockerClient.checkDaemon).not.toHaveBeenCalled();
    expect(extractor).not.toHaveBeenCalled();
  });

  it("preserves existing target dir and cleans up staging dir if manifest verification fails under --force", async () => {
    const cwd = await createTempCwd();
    const targetDir = path.join(cwd, "clinic-appointment-hardening");
    await mkdir(targetDir);
    await writeFile(path.join(targetDir, "existing.txt"), "precious", "utf8");

    const dockerClient = createFakeDockerClient();
    const badExtractor = createWritingExtractor("slug: INVALID SLUG\n");

    const result = await runPull(
      {
        slug: "clinic-appointment-hardening",
        stack: "express",
        force: true,
        cwd,
      },
      { dockerClient, extractWorkspace: badExtractor },
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.stage).toBe("manifest");
      expect(result.message).toContain("manifest verification");
    }

    // Existing folder untouched & staging folder removed.
    expect(await readdir(cwd)).toEqual(["clinic-appointment-hardening"]);
    expect(
      await readFile(path.join(targetDir, "existing.txt"), "utf8"),
    ).toBe("precious");
  });

  it("fails at resolve stage before touching filesystem or Docker on invalid inputs", async () => {
    const cwd = await createTempCwd();
    const dockerClient = createFakeDockerClient();

    const result = await runPull(
      {
        slug: "../evil",
        stack: "express",
        cwd,
      },
      { dockerClient },
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.stage).toBe("resolve");
    }
    expect(dockerClient.checkDaemon).not.toHaveBeenCalled();
  });
});
