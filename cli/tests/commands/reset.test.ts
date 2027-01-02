import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runDiff } from "../../src/commands/diff.js";
import { formatResetSuccess, runReset } from "../../src/commands/reset.js";
import { saveStarterSnapshot } from "../../src/workspace/snapshot.js";

const tempDirs: string[] = [];

async function createTempWorkspace(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-reset-cmd-"));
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

describe("runReset & formatResetSuccess", () => {
  it("succeeds immediately with already-clean when there are no edits or DB files", async () => {
    const dir = await createTempWorkspace();
    const result = await runReset({ dir });

    expect(result).toEqual({
      ok: true,
      status: "already-clean",
      dir: path.resolve(dir),
    });
    if (!result.ok) return;
    expect(formatResetSuccess(result)).toContain("already clean");
  });

  it("refuses to mutate disk without --yes and lists every affected file", async () => {
    const dir = await createTempWorkspace();
    await writeFile(path.join(dir, "index.ts"), "export const x = 99;\n", "utf8");
    await writeFile(path.join(dir, "extra.ts"), "stray\n", "utf8");
    await writeFile(path.join(dir, "dev.db"), "sqlite", "utf8");

    const blocked = await runReset({ dir, yes: false });
    expect(blocked.ok).toBe(false);
    if (blocked.ok) return;
    expect(blocked.kind).toBe("confirmation-required");
    if (blocked.kind !== "confirmation-required") return;

    expect(blocked.toRestore).toEqual(["index.ts"]);
    expect(blocked.toDelete).toEqual(["extra.ts"]);
    expect(blocked.runtimeFilesToRemove).toEqual(["dev.db"]);
    expect(blocked.message).toContain("--yes");

    // Verify zero disk mutations occurred!
    expect(await readFile(path.join(dir, "index.ts"), "utf8")).toBe(
      "export const x = 99;\n",
    );
  });

  it("applies reset with --yes and returns rps diff to empty", async () => {
    const dir = await createTempWorkspace();
    await writeFile(path.join(dir, "index.ts"), "export const x = 99;\n", "utf8");
    await writeFile(path.join(dir, "extra.ts"), "stray\n", "utf8");
    await writeFile(path.join(dir, "dev.db"), "sqlite", "utf8");

    const applied = await runReset({ dir, yes: true });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.status).toBe("reset-applied");
    if (applied.status !== "reset-applied") return;

    expect(applied.restored).toEqual(["index.ts"]);
    expect(applied.deleted).toEqual(["extra.ts"]);
    expect(applied.removedRuntimeFiles).toEqual(["dev.db"]);
    expect(formatResetSuccess(applied)).toContain("Restored:    1");

    const diffAfter = await runDiff({ dir });
    expect(diffAfter.ok).toBe(true);
    if (!diffAfter.ok) return;
    expect(diffAfter.data.totalChanges).toBe(0);
  });
});
