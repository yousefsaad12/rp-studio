import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  isSafeRelativeSnapshotPath,
  loadStarterSnapshot,
  saveStarterSnapshot,
  scanWorkspaceChanges,
  SNAPSHOT_DIR_NAME,
  SNAPSHOT_FILE_NAME,
  STARTER_DIR_NAME,
} from "../../src/workspace/snapshot.js";

const tempDirs: string[] = [];

async function createSampleWorkspace(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-snapshot-"));
  tempDirs.push(dir);

  await mkdir(path.join(dir, "src", "routes"), { recursive: true });
  await mkdir(path.join(dir, ".grader"), { recursive: true });
  await mkdir(path.join(dir, "data"), { recursive: true });
  await mkdir(path.join(dir, "node_modules", "pkg"), { recursive: true });
  await mkdir(path.join(dir, ".git"), { recursive: true });

  await writeFile(path.join(dir, "assessment.yaml"), "slug: demo\n", "utf8");
  await writeFile(
    path.join(dir, "src", "routes", "index.ts"),
    "export const v = 1;\n",
    "utf8",
  );
  await writeFile(
    path.join(dir, ".grader", "task.test.js"),
    "// grader\n",
    "utf8",
  );
  await writeFile(
    path.join(dir, "node_modules", "pkg", "index.js"),
    "ignored\n",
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

describe("isSafeRelativeSnapshotPath", () => {
  it("accepts clean POSIX relative paths and rejects traversal/absolute/internal paths", () => {
    expect(isSafeRelativeSnapshotPath("assessment.yaml")).toBe(true);
    expect(isSafeRelativeSnapshotPath("src/routes/index.ts")).toBe(true);
    expect(isSafeRelativeSnapshotPath(".grader/task.test.js")).toBe(true);

    const unsafe = [
      "",
      "../secret.txt",
      "src/../../secret.txt",
      "/etc/passwd",
      "C:/Windows/win.ini",
      "src\\windows.ts",
      ".rp-studio/snapshot.json",
      ".git/config",
      "a//b.ts",
      "bad\0name.ts",
    ];
    for (const candidate of unsafe) {
      expect(isSafeRelativeSnapshotPath(candidate)).toBe(false);
    }
  });
});

describe("saveStarterSnapshot & scanWorkspaceChanges", () => {
  it("saves clean starter copy + SHA-256 manifest, ignoring .git, node_modules, and *.db*", async () => {
    const dir = await createSampleWorkspace();

    const saved = await saveStarterSnapshot(dir);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.fileCount).toBe(3);

    const loaded = await loadStarterSnapshot(dir);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    expect(Object.keys(loaded.snapshot.files).sort()).toEqual([
      ".grader/task.test.js",
      "assessment.yaml",
      "src/routes/index.ts",
    ]);

    const starterCopy = await readFile(
      path.join(
        dir,
        SNAPSHOT_DIR_NAME,
        STARTER_DIR_NAME,
        "src",
        "routes",
        "index.ts",
      ),
      "utf8",
    );
    expect(starterCopy).toBe("export const v = 1;\n");

    const initialScan = await scanWorkspaceChanges(dir);
    expect(initialScan.ok).toBe(true);
    if (!initialScan.ok) return;
    expect(initialScan.changes).toEqual({
      added: [],
      modified: [],
      deleted: [],
    });
  });

  it("detects added, modified, and deleted files while ignoring runtime *.db* writes", async () => {
    const dir = await createSampleWorkspace();
    await saveStarterSnapshot(dir);

    await writeFile(
      path.join(dir, "src", "routes", "index.ts"),
      "export const v = 2;\n",
      "utf8",
    );
    await unlink(path.join(dir, ".grader", "task.test.js"));
    await mkdir(path.join(dir, "src", "helpers"), { recursive: true });
    await writeFile(
      path.join(dir, "src", "helpers", "lock.ts"),
      "export const lock = true;\n",
      "utf8",
    );
    await writeFile(path.join(dir, "data", "dev.db-wal"), "wal-bytes", "utf8");

    const scanned = await scanWorkspaceChanges(dir);
    expect(scanned.ok).toBe(true);
    if (!scanned.ok) return;

    expect(scanned.changes).toEqual({
      added: ["src/helpers/lock.ts"],
      modified: ["src/routes/index.ts"],
      deleted: [".grader/task.test.js"],
    });
  });

  it("rejects tampered snapshot.json containing path traversal keys", async () => {
    const dir = await createSampleWorkspace();
    await saveStarterSnapshot(dir);

    const snapshotPath = path.join(dir, SNAPSHOT_DIR_NAME, SNAPSHOT_FILE_NAME);
    await writeFile(
      snapshotPath,
      JSON.stringify({
        schemaVersion: 1,
        createdAt: new Date().toISOString(),
        files: {
          "../../evil.txt": "a".repeat(64),
        },
      }),
      "utf8",
    );

    const loaded = await loadStarterSnapshot(dir);
    expect(loaded.ok).toBe(false);
    if (!loaded.ok) {
      expect(loaded.kind).toBe("invalid-snapshot");
    }
  });
});
