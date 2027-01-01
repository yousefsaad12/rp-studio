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
import { afterEach, describe, expect, it } from "vitest";
import {
  commitStagedDir,
  createSiblingStageDir,
  validateTargetDir,
  withSiblingStage,
} from "../../src/workspace/staging.js";

const tempDirs: string[] = [];

async function createTempRoot(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-staging-"));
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

describe("validateTargetDir", () => {
  it("accepts a non-existent subdirectory inside cwd", async () => {
    const cwd = await createTempRoot();
    const result = await validateTargetDir("clinic-scenario", {
      force: false,
      cwd,
    });

    expect(result).toEqual({
      ok: true,
      targetDir: path.join(cwd, "clinic-scenario"),
      exists: false,
      isEmpty: true,
    });
  });

  it("accepts an existing empty directory without --force", async () => {
    const cwd = await createTempRoot();
    const emptyDir = path.join(cwd, "empty-target");
    await mkdir(emptyDir);

    const result = await validateTargetDir("empty-target", {
      force: false,
      cwd,
    });

    expect(result).toEqual({
      ok: true,
      targetDir: emptyDir,
      exists: true,
      isEmpty: true,
    });
  });

  it("rejects a non-empty directory unless --force is set", async () => {
    const cwd = await createTempRoot();
    const targetDir = path.join(cwd, "occupied");
    await mkdir(targetDir);
    await writeFile(path.join(targetDir, "old.txt"), "keep me", "utf8");

    const blocked = await validateTargetDir("occupied", {
      force: false,
      cwd,
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.message).toContain("--force");
    }

    const allowed = await validateTargetDir("occupied", {
      force: true,
      cwd,
    });
    expect(allowed).toEqual({
      ok: true,
      targetDir,
      exists: true,
      isEmpty: false,
    });
  });

  it("refuses blank paths, filesystem root, cwd, parent of cwd, and existing files", async () => {
    const parent = await createTempRoot();
    const cwd = path.join(parent, "nested");
    await mkdir(cwd);

    const existingFile = path.join(cwd, "file.txt");
    await writeFile(existingFile, "data", "utf8");

    const rootDir = path.parse(cwd).root;
    const badTargets = ["", "   ", rootDir, ".", "..", "file.txt"];

    for (const raw of badTargets) {
      const result = await validateTargetDir(raw, { force: true, cwd });
      expect(result.ok).toBe(false);
    }
  });
});

describe("createSiblingStageDir & commitStagedDir", () => {
  it("stages in the same parent dir and commits cleanly into a new target", async () => {
    const parent = await createTempRoot();
    const targetDir = path.join(parent, "demo");

    const stageDir = await createSiblingStageDir(targetDir);
    expect(path.dirname(stageDir)).toBe(parent);
    await writeFile(path.join(stageDir, "hello.txt"), "new content", "utf8");

    await commitStagedDir(stageDir, targetDir, false);

    expect(await readFile(path.join(targetDir, "hello.txt"), "utf8")).toBe(
      "new content",
    );
    expect(await readdir(parent)).toEqual(["demo"]);
  });

  it("replaces an existing non-empty target atomically with zero leftover temp dirs", async () => {
    const parent = await createTempRoot();
    const targetDir = path.join(parent, "demo");
    await mkdir(targetDir);
    await writeFile(path.join(targetDir, "stale.txt"), "old", "utf8");

    const stageDir = await createSiblingStageDir(targetDir);
    await writeFile(path.join(stageDir, "fresh.txt"), "new", "utf8");

    await commitStagedDir(stageDir, targetDir, true);

    expect(await readdir(targetDir)).toEqual(["fresh.txt"]);
    expect(await readFile(path.join(targetDir, "fresh.txt"), "utf8")).toBe(
      "new",
    );
    expect(await readdir(parent)).toEqual(["demo"]);
  });

  it("cleans up staging dir automatically when withSiblingStage work throws", async () => {
    const parent = await createTempRoot();
    const targetDir = path.join(parent, "demo");

    await expect(
      withSiblingStage({ targetDir, exists: false }, async (stageDir) => {
        await writeFile(path.join(stageDir, "partial.txt"), "junk", "utf8");
        throw new Error("simulated extract error");
      }),
    ).rejects.toThrow("simulated extract error");

    expect(await readdir(parent)).toEqual([]);
  });
});
