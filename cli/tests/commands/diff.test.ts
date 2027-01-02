import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { formatDiffOutput, runDiff } from "../../src/commands/diff.js";
import { saveStarterSnapshot } from "../../src/workspace/snapshot.js";

const tempDirs: string[] = [];

async function createTempWorkspace(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-diff-cmd-"));
  tempDirs.push(dir);
  await writeFile(path.join(dir, "index.ts"), "export const x = 1;\n", "utf8");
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

describe("runDiff & formatDiffOutput", () => {
  it("prints clean message when workspace matches starter snapshot", async () => {
    const dir = await createTempWorkspace();
    const result = await runDiff({ dir });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(formatDiffOutput(result.data)).toBe(
      "No changes from starter snapshot.",
    );
  });

  it("formats status + unified patch by default and status-only with --stat", async () => {
    const dir = await createTempWorkspace();
    await writeFile(path.join(dir, "index.ts"), "export const x = 2;\n", "utf8");

    const full = await runDiff({ dir });
    expect(full.ok).toBe(true);
    if (!full.ok) return;
    const fullOut = formatDiffOutput(full.data);
    expect(fullOut).toContain("M index.ts");
    expect(fullOut).toContain("1 file changed (1 modified).");
    expect(fullOut).toContain("-export const x = 1;");
    expect(fullOut).toContain("+export const x = 2;");

    const statOnly = await runDiff({ dir, stat: true });
    expect(statOnly.ok).toBe(true);
    if (!statOnly.ok) return;
    const statOut = formatDiffOutput(statOnly.data, { stat: true });
    expect(statOut).toContain("M index.ts");
    expect(statOut).not.toContain("@@");
  });

  it("returns not-found failure when run outside a pulled workspace", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-no-snap-"));
    tempDirs.push(dir);

    const result = await runDiff({ dir });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe("not-found");
    }
  });
});
