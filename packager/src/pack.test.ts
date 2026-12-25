import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_REGISTRY } from "./cli.js";
import type { DockerRunner } from "./docker.js";
import { formatManifestError, MANIFEST_FILENAME } from "./manifest.js";
import { runPack } from "./pack.js";
import { STAMPED_FILENAMES } from "./stamper.js";

const VALID_ASSESSMENT_YAML = [
  "slug: orders-sqlite-race",
  "title: Orders SQLite Race",
  "version: 1.2.0",
  "difficulty: mid",
  "timeboxMinutes: 60",
  "xpReward: 150",
  "stack:",
  "  runtime: node",
  "  framework: express",
  "  database: sqlite",
  "  orm: prisma",
  "  frontend: react-vite",
  "  testRunner: vitest",
  "healthcheck:",
  "  url: http://localhost:3001/api/health",
  "  intervalMs: 1000",
  "  timeoutMs: 30000",
  "commands:",
  "  dev: npm run dev",
  "  repro: npm run repro",
  "  testBaseline: npm run test:baseline",
  "",
].join("\n");

const createdDirs: string[] = [];

async function makeTempScenarioDir(yamlContent?: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-packager-"));
  createdDirs.push(dir);
  if (yamlContent !== undefined) {
    await writeFile(path.join(dir, MANIFEST_FILENAME), yamlContent, "utf8");
  }
  return dir;
}

afterEach(async () => {
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("runPack integration (temp directories)", () => {
  it("stamps Dockerfile, .dockerignore, and docker-compose.yml with LF endings for a valid manifest", async () => {
    const dir = await makeTempScenarioDir(VALID_ASSESSMENT_YAML);

    const result = await runPack({
      dir,
      registry: DEFAULT_REGISTRY,
      dryRun: false,
      force: false,
      build: false,
      push: false,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.profile).toBe("express");
    expect(result.imageRef).toBe(
      "ghcr.io/rp-studio/orders-sqlite-race:express-1.2.0",
    );
    expect(result.dryRun).toBe(false);
    expect(result.writtenFiles).toEqual([...STAMPED_FILENAMES]);
    expect(result.existingFiles).toEqual([]);

    for (const filename of STAMPED_FILENAMES) {
      const content = await readFile(path.join(dir, filename), "utf8");
      expect(content.length).toBeGreaterThan(0);
      expect(content).not.toContain("\r\n");
      expect(content.endsWith("\n")).toBe(true);
    }

    const dockerfile = await readFile(path.join(dir, "Dockerfile"), "utf8");
    expect(dockerfile).toContain("FROM node:22-bookworm-slim");
  });

  it("fails with not-found and writes nothing when assessment.yaml is missing", async () => {
    const dir = await makeTempScenarioDir();

    const result = await runPack({
      dir,
      registry: DEFAULT_REGISTRY,
      dryRun: false,
      force: false,
      build: false,
      push: false,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.stage).toBe("manifest");
    if (result.stage !== "manifest") return;
    expect(result.failure.kind).toBe("not-found");

    const entries = await readdir(dir);
    expect(entries).toEqual([]);
  });

  it("fails with invalid-manifest and field-level issues when assessment.yaml is invalid", async () => {
    const invalidYaml = [
      "slug: BAD SLUG!",
      "title: Broken Scenario",
      "difficulty: impossible",
      "",
    ].join("\n");
    const dir = await makeTempScenarioDir(invalidYaml);

    const result = await runPack({
      dir,
      registry: DEFAULT_REGISTRY,
      dryRun: false,
      force: false,
      build: false,
      push: false,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.stage).toBe("manifest");
    if (result.stage !== "manifest") return;
    expect(result.failure.kind).toBe("invalid-manifest");
    expect(result.failure.issues?.length).toBeGreaterThan(0);

    const formatted = formatManifestError(result.failure);
    expect(formatted).toContain("slug");

    const entries = await readdir(dir);
    expect(entries).toEqual([MANIFEST_FILENAME]);
  });

  it("validates and reports planned image ref on --dry-run without writing any files", async () => {
    const dir = await makeTempScenarioDir(VALID_ASSESSMENT_YAML);

    const result = await runPack({
      dir,
      registry: DEFAULT_REGISTRY,
      dryRun: true,
      force: false,
      build: true,
      push: false,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.dryRun).toBe(true);
    expect(result.profile).toBe("express");
    expect(result.imageRef).toBe(
      "ghcr.io/rp-studio/orders-sqlite-race:express-1.2.0",
    );
    expect(result.writtenFiles).toEqual([]);
    expect(result.existingFiles).toEqual([]);

    const entries = await readdir(dir);
    expect(entries).toEqual([MANIFEST_FILENAME]);
  });

  it("reports already-existing files on --dry-run without modifying them", async () => {
    const dir = await makeTempScenarioDir(VALID_ASSESSMENT_YAML);
    const customDockerfile = "# custom Dockerfile\n";
    await writeFile(path.join(dir, "Dockerfile"), customDockerfile, "utf8");

    const result = await runPack({
      dir,
      registry: DEFAULT_REGISTRY,
      dryRun: true,
      force: false,
      build: true,
      push: false,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.dryRun).toBe(true);
    expect(result.writtenFiles).toEqual([]);
    expect(result.existingFiles).toEqual(["Dockerfile"]);

    const after = await readFile(path.join(dir, "Dockerfile"), "utf8");
    expect(after).toBe(customDockerfile);
  });

  it("fails closed when any target file exists without --force and writes zero files", async () => {
    const dir = await makeTempScenarioDir(VALID_ASSESSMENT_YAML);
    const customCompose = "# custom compose\n";
    await writeFile(
      path.join(dir, "docker-compose.yml"),
      customCompose,
      "utf8",
    );

    const result = await runPack({
      dir,
      registry: DEFAULT_REGISTRY,
      dryRun: false,
      force: false,
      build: false,
      push: false,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.stage).toBe("stamp");
    if (result.stage !== "stamp") return;
    expect(result.failure.kind).toBe("files-exist");
    expect(result.failure.existingFiles).toEqual(["docker-compose.yml"]);
    expect(result.failure.writtenFiles).toEqual([]);
    expect(result.failure.message).toContain("--force");

    // Existing file untouched AND neither of the other 2 files was written
    const entries = (await readdir(dir)).sort();
    expect(entries).toEqual([MANIFEST_FILENAME, "docker-compose.yml"].sort());
    const after = await readFile(path.join(dir, "docker-compose.yml"), "utf8");
    expect(after).toBe(customCompose);
  });

  it("overwrites existing files cleanly when --force is passed", async () => {
    const dir = await makeTempScenarioDir(VALID_ASSESSMENT_YAML);
    await writeFile(path.join(dir, "Dockerfile"), "# old dockerfile\n", "utf8");

    const result = await runPack({
      dir,
      registry: DEFAULT_REGISTRY,
      dryRun: false,
      force: true,
      build: false,
      push: false,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.dryRun).toBe(false);
    expect(result.writtenFiles).toEqual([...STAMPED_FILENAMES]);
    expect(result.existingFiles).toEqual(["Dockerfile"]);

    const dockerfile = await readFile(path.join(dir, "Dockerfile"), "utf8");
    expect(dockerfile).toContain("FROM node:22-bookworm-slim");
    expect(dockerfile).not.toContain("# old dockerfile");
  });

  it("skips dockerRunner completely when build is false (--no-build)", async () => {
    const dir = await makeTempScenarioDir(VALID_ASSESSMENT_YAML);
    const dockerRunner: DockerRunner = {
      checkDaemon: vi.fn(),
      buildImage: vi.fn(),
      pushImage: vi.fn(),
    };

    const result = await runPack(
      {
        dir,
        registry: DEFAULT_REGISTRY,
        dryRun: false,
        force: false,
        build: false,
        push: false,
      },
      { dockerRunner },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.built).toBe(false);
    expect(result.pushed).toBe(false);
    expect(dockerRunner.checkDaemon).not.toHaveBeenCalled();
    expect(dockerRunner.buildImage).not.toHaveBeenCalled();
    expect(dockerRunner.pushImage).not.toHaveBeenCalled();
  });

  it("runs checkDaemon then buildImage when build is true", async () => {
    const dir = await makeTempScenarioDir(VALID_ASSESSMENT_YAML);
    const dockerRunner: DockerRunner = {
      checkDaemon: vi.fn().mockResolvedValue({ ok: true }),
      buildImage: vi.fn().mockResolvedValue({ ok: true }),
      pushImage: vi.fn(),
    };

    const result = await runPack(
      {
        dir,
        registry: DEFAULT_REGISTRY,
        dryRun: false,
        force: false,
        build: true,
        push: false,
      },
      { dockerRunner },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.built).toBe(true);
    expect(result.pushed).toBe(false);
    expect(dockerRunner.checkDaemon).toHaveBeenCalledOnce();
    expect(dockerRunner.buildImage).toHaveBeenCalledWith(
      path.resolve(dir),
      "ghcr.io/rp-studio/orders-sqlite-race:express-1.2.0",
    );
    expect(dockerRunner.pushImage).not.toHaveBeenCalled();
  });

  it("runs checkDaemon, buildImage, and pushImage when push is true", async () => {
    const dir = await makeTempScenarioDir(VALID_ASSESSMENT_YAML);
    const dockerRunner: DockerRunner = {
      checkDaemon: vi.fn().mockResolvedValue({ ok: true }),
      buildImage: vi.fn().mockResolvedValue({ ok: true }),
      pushImage: vi.fn().mockResolvedValue({ ok: true }),
    };

    const result = await runPack(
      {
        dir,
        registry: DEFAULT_REGISTRY,
        dryRun: false,
        force: false,
        build: true,
        push: true,
      },
      { dockerRunner },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.built).toBe(true);
    expect(result.pushed).toBe(true);
    expect(dockerRunner.pushImage).toHaveBeenCalledWith(
      "ghcr.io/rp-studio/orders-sqlite-race:express-1.2.0",
    );
  });

  it("stops at stage: docker and skips buildImage and pushImage when checkDaemon fails", async () => {
    const dir = await makeTempScenarioDir(VALID_ASSESSMENT_YAML);
    const dockerRunner: DockerRunner = {
      checkDaemon: vi.fn().mockResolvedValue({
        ok: false,
        kind: "daemon-unavailable",
        exitCode: 1,
        message: "Docker daemon is not running.",
      }),
      buildImage: vi.fn(),
      pushImage: vi.fn(),
    };

    const result = await runPack(
      {
        dir,
        registry: DEFAULT_REGISTRY,
        dryRun: false,
        force: false,
        build: true,
        push: true,
      },
      { dockerRunner },
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.stage).toBe("docker");
    if (result.stage !== "docker") return;
    expect(result.failure.kind).toBe("daemon-unavailable");
    expect(dockerRunner.buildImage).not.toHaveBeenCalled();
    expect(dockerRunner.pushImage).not.toHaveBeenCalled();
  });
});
