import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resetWorkspace } from "../../src/workspace/reset.js";
import {
  saveStarterSnapshot,
  scanWorkspaceChanges,
} from "../../src/workspace/snapshot.js";

const tempDirs: string[] = [];

async function createSampleWorkspace(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-reset-"));
  tempDirs.push(dir);

  await mkdir(path.join(dir, "src", "routes"), { recursive: true });
  await mkdir(path.join(dir, "data"), { recursive: true });
  await mkdir(path.join(dir, ".git"), { recursive: true });

  await writeFile(path.join(dir, "assessment.yaml"), "slug: demo\n", "utf8");
  await writeFile(
    path.join(dir, "src", "routes", "index.ts"),
    "export const v = 1;\n",
    "utf8",
  );
  await writeFile(path.join(dir, ".git", "HEAD"), "ref: refs/heads/main\n");
  await writeFile(path.join(dir, "data", "dev.db"), "sqlite-bytes", "utf8");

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

describe("resetWorkspace", () => {
  it("restores modified/deleted files, removes added files & empty dirs, wipes *.db*, and returns diff to empty", async () => {
    const dir = await createSampleWorkspace();
    await saveStarterSnapshot(dir);

    await writeFile(
      path.join(dir, "src", "routes", "index.ts"),
      "broken code\n",
      "utf8",
    );
    await unlink(path.join(dir, "assessment.yaml"));
    await mkdir(path.join(dir, "src", "extra"), { recursive: true });
    await writeFile(
      path.join(dir, "src", "extra", "tmp.ts"),
      "stray file\n",
      "utf8",
    );
    await writeFile(path.join(dir, "data", "dev.db-shm"), "shm", "utf8");

    const reset = await resetWorkspace(dir);
    expect(reset.ok).toBe(true);
    if (!reset.ok) return;

    expect(reset.restored).toEqual(["assessment.yaml", "src/routes/index.ts"]);
    expect(reset.deleted).toEqual(["src/extra/tmp.ts"]);
    expect(reset.removedRuntimeFiles).toEqual(["data/dev.db", "data/dev.db-shm"]);

    expect(
      await readFile(path.join(dir, "src", "routes", "index.ts"), "utf8"),
    ).toBe("export const v = 1;\n");
    expect(await readFile(path.join(dir, "assessment.yaml"), "utf8")).toBe(
      "slug: demo\n",
    );
    expect(await readFile(path.join(dir, ".git", "HEAD"), "utf8")).toBe(
      "ref: refs/heads/main\n",
    );

    const afterScan = await scanWorkspaceChanges(dir);
    expect(afterScan.ok).toBe(true);
    if (!afterScan.ok) return;
    expect(afterScan.changes).toEqual({
      added: [],
      modified: [],
      deleted: [],
    });
  });

  it("fails cleanly when no snapshot exists", async () => {
    const dir = await createSampleWorkspace();
    const reset = await resetWorkspace(dir);
    expect(reset.ok).toBe(false);
    if (!reset.ok) {
      expect(reset.kind).toBe("not-found");
    }
  });

  it("does not follow or delete external targets when removing a planted symlink", async () => {
    const dir = await createSampleWorkspace();
    const outsideDir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-ext-"));
    tempDirs.push(outsideDir);
    const outsideFile = path.join(outsideDir, "precious.txt");
    await writeFile(outsideFile, "do not touch", "utf8");

    await saveStarterSnapshot(dir);

    let symlinkCreated = false;
    try {
      await symlink(outsideFile, path.join(dir, "planted-link.txt"));
      symlinkCreated = true;
    } catch {
      // Windows without Developer Mode may refuse symlink creation with EPERM.
    }

    if (symlinkCreated) {
      const reset = await resetWorkspace(dir);
      expect(reset.ok).toBe(true);
      expect(await readFile(outsideFile, "utf8")).toBe("do not touch");
    }
  });
});
