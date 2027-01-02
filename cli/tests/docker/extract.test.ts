import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildDockerExtractArgs,
  extractFromChildProcess,
  extractWorkspace,
  WORKSPACE_EXTRACT_EXCLUDES,
} from "../../src/docker/extract.js";
import { buildTarBuffer } from "../helpers/tar-builder.js";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rp-studio-extract-"));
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

describe("buildDockerExtractArgs", () => {
  it("constructs locked-down docker run args with all required excludes", () => {
    const imageRef =
      "ghcr.io/rp-studio/clinic-appointment-hardening:express-1.0.0";
    const args = buildDockerExtractArgs(imageRef);

    expect(args.slice(0, 8)).toEqual([
      "run",
      "--rm",
      "--pull=never",
      "--network=none",
      "--read-only",
      "--entrypoint",
      "tar",
      imageRef,
    ]);
    for (const pattern of WORKSPACE_EXTRACT_EXCLUDES) {
      expect(args).toContain(`--exclude=${pattern}`);
    }
    expect(args.slice(-3)).toEqual(["-C", "/app", "."]);
  });
});

describe("extractFromChildProcess & extractWorkspace", () => {
  it("rejects unsafe imageRef before spawning Docker", async () => {
    const targetDir = await createTempDir();
    const result = await extractWorkspace("--privileged", targetDir);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe("invalid-image-ref");
    }
  });

  it("returns docker-not-installed when executable is missing", async () => {
    const targetDir = await createTempDir();
    const result = await extractFromChildProcess(
      "__rp_studio_missing_docker__",
      [],
      targetDir,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe("docker-not-installed");
    }
  });

  it("streams tar bytes from a child process and unpacks them cleanly", async () => {
    const targetDir = await createTempDir();
    const tarBase64 = buildTarBuffer([
      { name: "hello.txt", typeflag: "0", content: "world\n" },
    ]).toString("base64");

    const result = await extractFromChildProcess(
      process.execPath,
      [
        "-e",
        `process.stdout.write(Buffer.from(${JSON.stringify(tarBase64)}, "base64"));`,
      ],
      targetDir,
      { timeoutMs: 5_000 },
    );

    expect(result).toEqual({ ok: true, fileCount: 1, totalBytes: 6 });
    expect(await readFile(path.join(targetDir, "hello.txt"), "utf8")).toBe(
      "world\n",
    );
  });

  it("prioritizes child non-zero exit + stderr over empty-archive error", async () => {
    const targetDir = await createTempDir();
    const result = await extractFromChildProcess(
      process.execPath,
      [
        "-e",
        'process.stderr.write("Unable to find image locally\\n"); process.exit(125);',
      ],
      targetDir,
      { timeoutMs: 5_000 },
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe("extract-failed");
      expect(result.exitCode).toBe(125);
      expect(result.message).toContain("Unable to find image locally");
    }
  });

  it("aborts and kills the child process immediately on unsafe archive entries", async () => {
    const targetDir = await createTempDir();
    const hostileBase64 = buildTarBuffer([
      { name: "bad-link", typeflag: "2", linkname: "/etc/passwd" },
    ]).toString("base64");

    const script = [
      `process.stdout.write(Buffer.from(${JSON.stringify(hostileBase64)}, "base64"));`,
      "setTimeout(() => {}, 30_000);",
    ].join(" ");

    const result = await extractFromChildProcess(
      process.execPath,
      ["-e", script],
      targetDir,
      { timeoutMs: 5_000 },
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe("unsafe-archive");
    }
  });

  it("enforces timeoutMs on a hanging child process", async () => {
    const targetDir = await createTempDir();
    const result = await extractFromChildProcess(
      process.execPath,
      ["-e", "setTimeout(() => {}, 30_000);"],
      targetDir,
      { timeoutMs: 150 },
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe("timeout");
    }
  });
});
