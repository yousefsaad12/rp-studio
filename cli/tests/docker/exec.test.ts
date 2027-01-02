import { describe, expect, it } from "vitest";
import {
  MAX_CAPTURED_OUTPUT_BYTES,
  MAX_CAPTURED_STDERR_BYTES,
  resolveExecutable,
  spawnCommand,
} from "../../src/docker/exec.js";

describe("resolveExecutable", () => {
  it("keeps explicit executable paths unchanged", () => {
    expect(resolveExecutable(process.execPath)).toBe(process.execPath);
  });

  it("returns null on Windows for a nonexistent unqualified binary", () => {
    const missing = "__rp_studio_definitely_missing_binary__";
    const resolved = resolveExecutable(missing);
    if (process.platform === "win32") {
      expect(resolved).toBeNull();
    } else {
      expect(resolved).toBe(missing);
    }
  });
});

describe("spawnCommand", () => {
  it("returns ENOENT when the executable does not exist", async () => {
    const result = await spawnCommand(
      "__rp_studio_definitely_missing_binary__",
      [],
      { mode: "capture-stderr" },
    );

    expect(result.exitCode).toBeNull();
    expect(result.timedOut).toBe(false);
    expect(result.errorCode).toBe("ENOENT");
  });

  it("captures stderr and exit code on non-zero exit", async () => {
    const result = await spawnCommand(
      process.execPath,
      ["-e", "process.stderr.write('boom\\n'); process.exit(7);"],
      { mode: "capture-stderr", timeoutMs: 5_000 },
    );

    expect(result.exitCode).toBe(7);
    expect(result.signal).toBeNull();
    expect(result.timedOut).toBe(false);
    expect(result.stderr).toBe("boom");
  });

  it("caps stderr at MAX_CAPTURED_STDERR_BYTES without deadlocking on large stdout/stderr", async () => {
    const script = [
      "process.stdout.write('O'.repeat(128 * 1024));",
      "process.stderr.write('E'.repeat(128 * 1024));",
      "process.exit(1);",
    ].join(" ");

    const result = await spawnCommand(process.execPath, ["-e", script], {
      mode: "capture-stderr",
      timeoutMs: 5_000,
    });

    expect(result.exitCode).toBe(1);
    expect(result.timedOut).toBe(false);
    expect(Buffer.byteLength(result.stderr, "utf8")).toBe(
      MAX_CAPTURED_STDERR_BYTES,
    );
  });

  it("kills a hanging child process when timeoutMs expires", async () => {
    const result = await spawnCommand(
      process.execPath,
      ["-e", "setTimeout(() => {}, 30_000);"],
      { mode: "capture-stderr", timeoutMs: 150 },
    );

    expect(result.timedOut).toBe(true);
    expect(result.exitCode).not.toBe(0);
  });

  it("captures bounded stdout and stderr in capture-output mode without deadlocking", async () => {
    const script = [
      "process.stdout.write('A'.repeat(64 * 1024));",
      "process.stderr.write('B'.repeat(64 * 1024));",
    ].join(" ");

    const result = await spawnCommand(process.execPath, ["-e", script], {
      mode: "capture-output",
      timeoutMs: 5_000,
    });

    expect(result.exitCode).toBe(0);
    expect(Buffer.byteLength(result.stdout ?? "", "utf8")).toBe(
      MAX_CAPTURED_OUTPUT_BYTES,
    );
    expect(Buffer.byteLength(result.stderr, "utf8")).toBe(
      MAX_CAPTURED_OUTPUT_BYTES,
    );
  });
});
