import { mkdir, mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  computeWorkspaceDiff,
  isBinaryBuffer,
} from "../../src/workspace/diff.js";
import { saveStarterSnapshot } from "../../src/workspace/snapshot.js";

const tempDirs: string[] = [];

async function createWorkspace(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-diff-"));
  tempDirs.push(dir);
  await mkdir(path.join(dir, "src"), { recursive: true });
  await writeFile(
    path.join(dir, "src", "app.ts"),
    "const a = 1;\nconst b = 2;\n",
    "utf8",
  );
  await writeFile(path.join(dir, "src", "old.ts"), "export {};\n", "utf8");
  await saveStarterSnapshot(dir);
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

describe("isBinaryBuffer", () => {
  it("detects NUL bytes as binary and UTF-8 text as non-binary", () => {
    expect(isBinaryBuffer(Buffer.from("hello world\n", "utf8"))).toBe(false);
    expect(isBinaryBuffer(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00]))).toBe(
      true,
    );
  });
});

describe("computeWorkspaceDiff", () => {
  it("returns zero changes on a clean workspace", async () => {
    const dir = await createWorkspace();
    const result = await computeWorkspaceDiff(dir);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.totalChanges).toBe(0);
    expect(result.data.files).toEqual([]);
  });

  it("generates git-style unified diffs for added, modified, and deleted text files", async () => {
    const dir = await createWorkspace();
    await writeFile(
      path.join(dir, "src", "app.ts"),
      "const a = 1;\nconst b = 99;\n",
      "utf8",
    );
    await writeFile(
      path.join(dir, "src", "new.ts"),
      "export const created = true;\n",
      "utf8",
    );
    await unlink(path.join(dir, "src", "old.ts"));

    const result = await computeWorkspaceDiff(dir);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.totalChanges).toBe(3);

    const mod = result.data.files.find((f) => f.path === "src/app.ts");
    expect(mod?.status).toBe("modified");
    expect(mod?.patch).toContain("--- a/src/app.ts");
    expect(mod?.patch).toContain("+++ b/src/app.ts");
    expect(mod?.patch).toContain("-const b = 2;");
    expect(mod?.patch).toContain("+const b = 99;");

    const added = result.data.files.find((f) => f.path === "src/new.ts");
    expect(added?.status).toBe("added");
    expect(added?.patch).toContain("--- /dev/null");
    expect(added?.patch).toContain("+export const created = true;");

    const del = result.data.files.find((f) => f.path === "src/old.ts");
    expect(del?.status).toBe("deleted");
    expect(del?.patch).toContain("+++ /dev/null");
    expect(del?.patch).toContain("-export {};");
  });

  it("skips patches for binary files and files exceeding maxFileBytes", async () => {
    const dir = await createWorkspace();
    await writeFile(
      path.join(dir, "src", "image.png"),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]),
    );
    await writeFile(path.join(dir, "src", "huge.log"), "X".repeat(500), "utf8");

    const result = await computeWorkspaceDiff(dir, { maxFileBytes: 100 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const bin = result.data.files.find((f) => f.path === "src/image.png");
    expect(bin?.skippedReason).toBe("binary");
    expect(bin?.patch).toBeUndefined();

    const big = result.data.files.find((f) => f.path === "src/huge.log");
    expect(big?.skippedReason).toBe("too-large");
    expect(big?.patch).toBeUndefined();
  });

  it("omits patches when includePatches is false (--stat mode)", async () => {
    const dir = await createWorkspace();
    await writeFile(path.join(dir, "src", "app.ts"), "changed\n", "utf8");

    const result = await computeWorkspaceDiff(dir, { includePatches: false });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.files).toEqual([
      { path: "src/app.ts", status: "modified" },
    ]);
  });
});
