import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  GRADER_DIR_NAME,
  INTEGRITY_FILE_NAME,
  isSafeIntegrityPath,
  verifyIntegrity,
} from "../../src/grader/integrity.js";

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

const tempDirs: string[] = [];

async function createSealedWorkspace(options: {
  withBlueprint?: boolean;
  blueprintContractHash?: string;
} = {}): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-integrity-"));
  tempDirs.push(dir);

  await mkdir(path.join(dir, GRADER_DIR_NAME), { recursive: true });
  await mkdir(path.join(dir, "tests"), { recursive: true });

  const baselineContent = "// baseline test\n";
  const task1Content = "// task 1 test\n";
  await writeFile(
    path.join(dir, "tests", "baseline.test.mjs"),
    baselineContent,
    "utf8",
  );
  await writeFile(
    path.join(dir, GRADER_DIR_NAME, "task-1.test.mjs"),
    task1Content,
    "utf8",
  );

  let contractHash = options.blueprintContractHash;
  if (options.withBlueprint) {
    const bp = { slug: "demo", stage: "starter", tasks: [{ id: "task-1", weight: 100 }] };
    await writeFile(path.join(dir, "blueprint.json"), JSON.stringify(bp), "utf8");
    contractHash ??= sha256(
      JSON.stringify({ slug: "demo", tasks: [{ id: "task-1", weight: 100 }] }),
    );
  }

  const integrity = {
    sealedAt: "2026-12-25T00:00:00.000Z",
    ...(contractHash ? { blueprintContractHash: contractHash } : {}),
    files: {
      "tests/baseline.test.mjs": sha256(baselineContent),
      ".grader/task-1.test.mjs": sha256(task1Content),
    },
  };

  await writeFile(
    path.join(dir, GRADER_DIR_NAME, INTEGRITY_FILE_NAME),
    JSON.stringify(integrity, null, 2),
    "utf8",
  );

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

describe("isSafeIntegrityPath", () => {
  it("allows .grader and tests relative POSIX paths while blocking traversal/absolute/internal paths", () => {
    expect(isSafeIntegrityPath(".grader/task-1.test.mjs")).toBe(true);
    expect(isSafeIntegrityPath("tests/baseline.test.mjs")).toBe(true);

    for (const bad of [
      "",
      "../../etc/passwd",
      "/etc/passwd",
      "C:/Windows/win.ini",
      ".grader\\task-1.test.mjs",
      ".rp-studio/snapshot.json",
      ".git/HEAD",
      "bad\0file",
    ]) {
      expect(isSafeIntegrityPath(bad)).toBe(false);
    }
  });
});

describe("verifyIntegrity", () => {
  it("verifies an unmodified sealed workspace cleanly (even without blueprint.json)", async () => {
    const dir = await createSealedWorkspace();
    const result = await verifyIntegrity(dir);

    expect(result).toEqual({
      ok: true,
      status: "verified",
      checkedFiles: 2,
      sealedAt: "2026-12-25T00:00:00.000Z",
    });
  });

  it("detects modified and deleted sealed grading files (fail-closed)", async () => {
    const dir = await createSealedWorkspace();
    await writeFile(
      path.join(dir, GRADER_DIR_NAME, "task-1.test.mjs"),
      "// tampered!\n",
      "utf8",
    );
    await unlink(path.join(dir, "tests", "baseline.test.mjs"));

    const result = await verifyIntegrity(dir);
    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.status).toBe("tampered");
    expect(result.tamperedFiles).toEqual([
      ".grader/task-1.test.mjs",
      "tests/baseline.test.mjs",
    ]);
  });

  it("fails closed with status=missing when .integrity.json does not exist", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-no-int-"));
    tempDirs.push(dir);

    const result = await verifyIntegrity(dir);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe("missing");
    }
  });

  it("rejects path traversal entries or corrupt JSON in .integrity.json", async () => {
    const dir = await createSealedWorkspace();
    await writeFile(
      path.join(dir, GRADER_DIR_NAME, INTEGRITY_FILE_NAME),
      JSON.stringify({
        files: { "../../evil.txt": "a".repeat(64) },
      }),
      "utf8",
    );

    const result = await verifyIntegrity(dir);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe("invalid");
    }
  });

  it("verifies optional blueprintContractHash (ignoring stage field) when blueprint.json exists", async () => {
    const dir = await createSealedWorkspace({ withBlueprint: true });

    // Changing only `stage` must still pass.
    await writeFile(
      path.join(dir, "blueprint.json"),
      JSON.stringify({
        slug: "demo",
        stage: "graded",
        tasks: [{ id: "task-1", weight: 100 }],
      }),
      "utf8",
    );
    expect((await verifyIntegrity(dir)).ok).toBe(true);

    // Modifying task weight must fail as tampered.
    await writeFile(
      path.join(dir, "blueprint.json"),
      JSON.stringify({
        slug: "demo",
        stage: "graded",
        tasks: [{ id: "task-1", weight: 50 }],
      }),
      "utf8",
    );
    const tampered = await verifyIntegrity(dir);
    expect(tampered.ok).toBe(false);
    if (!tampered.ok) {
      expect(tampered.status).toBe("tampered");
      expect(tampered.tamperedFiles).toContain(
        "blueprint.json (contract modified)",
      );
    }
  });
});
