import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { extractTarStream } from "../../src/docker/tar.js";
import { buildTarBuffer, type SyntheticTarEntry } from "../helpers/tar-builder.js";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-tar-"));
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

describe("extractTarStream", () => {
  it("unpacks valid directories and files while preserving LF line endings", async () => {
    const targetDir = await createTempDir();
    const archive = buildTarBuffer([
      { name: "./", typeflag: "5" },
      { name: "./src/", typeflag: "5" },
      { name: "./assessment.yaml", typeflag: "0", content: "slug: demo\n" },
      {
        name: "./src/index.ts",
        typeflag: "0",
        content: "export const ok = true;\n",
      },
    ]);

    const result = await extractTarStream(Readable.from([archive]), targetDir);

    expect(result).toEqual({
      ok: true,
      fileCount: 2,
      totalBytes:
        Buffer.byteLength("slug: demo\n") +
        Buffer.byteLength("export const ok = true;\n"),
    });
    expect(
      await readFile(path.join(targetDir, "assessment.yaml"), "utf8"),
    ).toBe("slug: demo\n");
    expect(
      await readFile(path.join(targetDir, "src", "index.ts"), "utf8"),
    ).toBe("export const ok = true;\n");
  });

  it("blocks Tar-Slip (../) path traversal entries loudly", async () => {
    const targetDir = await createTempDir();
    const archive = buildTarBuffer([
      { name: "../../evil.txt", typeflag: "0", content: "pwned" },
    ]);

    const result = await extractTarStream(Readable.from([archive]), targetDir);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe("unsafe-archive");
      expect(result.message).toContain("evil.txt");
    }
  });

  it("blocks absolute POSIX and Windows drive-letter paths", async () => {
    const targetDir = await createTempDir();
    const posixAbs = buildTarBuffer([
      { name: "/etc/evil.txt", typeflag: "0", content: "nope" },
    ]);
    const winAbs = buildTarBuffer([
      { name: "C:/Windows/evil.txt", typeflag: "0", content: "nope" },
    ]);

    const r1 = await extractTarStream(Readable.from([posixAbs]), targetDir);
    const r2 = await extractTarStream(Readable.from([winAbs]), targetDir);

    expect(r1.ok).toBe(false);
    expect(r2.ok).toBe(false);
    if (!r1.ok) expect(r1.kind).toBe("unsafe-archive");
    if (!r2.ok) expect(r2.kind).toBe("unsafe-archive");
  });

  it("rejects symlinks, hardlinks, and special FIFO entries", async () => {
    const targetDir = await createTempDir();
    const cases: SyntheticTarEntry[] = [
      { name: "link", typeflag: "2", linkname: "/etc/passwd" },
      { name: "hardlink", typeflag: "1", linkname: "assessment.yaml" },
      { name: "pipe", typeflag: "6" },
    ];

    for (const entry of cases) {
      const archive = buildTarBuffer([entry]);
      const result = await extractTarStream(
        Readable.from([archive]),
        targetDir,
      );
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.kind).toBe("unsafe-archive");
      }
    }
  });

  it("enforces maxEntries and maxBytes caps (tar-bomb protection)", async () => {
    const targetDir = await createTempDir();
    const manyEntries = buildTarBuffer([
      { name: "a.txt", typeflag: "0", content: "1" },
      { name: "b.txt", typeflag: "0", content: "2" },
      { name: "c.txt", typeflag: "0", content: "3" },
    ]);

    const entryLimitResult = await extractTarStream(
      Readable.from([manyEntries]),
      targetDir,
      { maxEntries: 2 },
    );
    expect(entryLimitResult.ok).toBe(false);
    if (!entryLimitResult.ok) {
      expect(entryLimitResult.kind).toBe("limit-exceeded");
    }

    const bigFile = buildTarBuffer([
      { name: "big.bin", typeflag: "0", content: "A".repeat(200) },
    ]);
    const byteLimitResult = await extractTarStream(
      Readable.from([bigFile]),
      targetDir,
      { maxBytes: 100 },
    );
    expect(byteLimitResult.ok).toBe(false);
    if (!byteLimitResult.ok) {
      expect(byteLimitResult.kind).toBe("limit-exceeded");
    }
  });

  it("fails when the archive contains zero files", async () => {
    const targetDir = await createTempDir();
    const emptyArchive = buildTarBuffer([{ name: "./", typeflag: "5" }]);

    const result = await extractTarStream(
      Readable.from([emptyArchive]),
      targetDir,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe("extract-failed");
      expect(result.message).toContain("no files");
    }
  });
});
