import { describe, expect, it, vi } from "vitest";
import {
  createDockerClient,
  DEFAULT_DOCKER_CHECK_TIMEOUT_MS,
  type CommandExecResult,
  type CommandExecutor,
} from "../../src/docker/client.js";

const VALID_IMAGE_REF =
  "ghcr.io/rp-studio/clinic-appointment-hardening:express-1.0.0";

function makeResult(
  overrides: Partial<CommandExecResult> = {},
): CommandExecResult {
  return {
    exitCode: 0,
    signal: null,
    stderr: "",
    timedOut: false,
    ...overrides,
  };
}

describe("createDockerClient", () => {
  describe("checkDaemon", () => {
    it("runs `docker info` in capture-stderr mode with default timeout", async () => {
      const exec = vi.fn<CommandExecutor>().mockResolvedValue(makeResult());
      const client = createDockerClient(exec);

      const result = await client.checkDaemon();

      expect(result).toEqual({ ok: true });
      expect(exec).toHaveBeenCalledWith("docker", ["info"], {
        mode: "capture-stderr",
        timeoutMs: DEFAULT_DOCKER_CHECK_TIMEOUT_MS,
      });
    });

    it("returns docker-not-installed on ENOENT", async () => {
      const exec = vi
        .fn<CommandExecutor>()
        .mockResolvedValue(makeResult({ exitCode: null, errorCode: "ENOENT" }));
      const client = createDockerClient(exec);

      const result = await client.checkDaemon();

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.kind).toBe("docker-not-installed");
      }
    });

    it("returns timeout when daemon check hangs", async () => {
      const exec = vi
        .fn<CommandExecutor>()
        .mockResolvedValue(makeResult({ exitCode: null, timedOut: true }));
      const client = createDockerClient(exec);

      const result = await client.checkDaemon();

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.kind).toBe("timeout");
      }
    });

    it("returns daemon-unavailable with exitCode and sanitized stderr details", async () => {
      const exec = vi.fn<CommandExecutor>().mockResolvedValue(
        makeResult({
          exitCode: 1,
          stderr:
            "\x1b[31mpermission denied while trying to connect to /var/run/docker.sock\x1b[0m",
        }),
      );
      const client = createDockerClient(exec);

      const result = await client.checkDaemon();

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.kind).toBe("daemon-unavailable");
        expect(result.exitCode).toBe(1);
        expect(result.message).toContain("permission denied");
        expect(result.message).not.toContain("\x1b");
      }
    });
  });

  describe("imageExists", () => {
    it("rejects unsafe image refs before invoking exec", async () => {
      const exec = vi.fn<CommandExecutor>();
      const client = createDockerClient(exec);

      const result = await client.imageExists("--format={{.Id}}");

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.kind).toBe("invalid-image-ref");
      }
      expect(exec).not.toHaveBeenCalled();
    });

    it("returns { ok: true, exists: true } when docker image inspect exits 0", async () => {
      const exec = vi.fn<CommandExecutor>().mockResolvedValue(makeResult());
      const client = createDockerClient(exec);

      const result = await client.imageExists(VALID_IMAGE_REF);

      expect(result).toEqual({ ok: true, exists: true });
      expect(exec).toHaveBeenCalledWith(
        "docker",
        ["image", "inspect", VALID_IMAGE_REF],
        {
          mode: "capture-stderr",
          timeoutMs: DEFAULT_DOCKER_CHECK_TIMEOUT_MS,
        },
      );
    });

    it("returns { ok: true, exists: false } when Docker reports missing image", async () => {
      const exec = vi.fn<CommandExecutor>().mockResolvedValue(
        makeResult({
          exitCode: 1,
          stderr: `Error: No such image: ${VALID_IMAGE_REF}`,
        }),
      );
      const client = createDockerClient(exec);

      const result = await client.imageExists(VALID_IMAGE_REF);

      expect(result).toEqual({ ok: true, exists: false });
    });

    it("returns daemon-unavailable instead of exists:false when daemon is down", async () => {
      const exec = vi.fn<CommandExecutor>().mockResolvedValue(
        makeResult({
          exitCode: 1,
          stderr:
            "error during connect: open //./pipe/dockerDesktopLinuxEngine: file not found",
        }),
      );
      const client = createDockerClient(exec);

      const result = await client.imageExists(VALID_IMAGE_REF);

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.kind).toBe("daemon-unavailable");
      }
    });
  });

  describe("pullImage", () => {
    it("rejects unsafe image refs before invoking exec", async () => {
      const exec = vi.fn<CommandExecutor>();
      const client = createDockerClient(exec);

      const result = await client.pullImage("ghcr.io/rp-studio/demo --all-tags");

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.kind).toBe("invalid-image-ref");
      }
      expect(exec).not.toHaveBeenCalled();
    });

    it("streams docker pull with inherit mode and no timeout", async () => {
      const exec = vi.fn<CommandExecutor>().mockResolvedValue(makeResult());
      const client = createDockerClient(exec);

      const result = await client.pullImage(VALID_IMAGE_REF);

      expect(result).toEqual({ ok: true });
      expect(exec).toHaveBeenCalledWith("docker", ["pull", VALID_IMAGE_REF], {
        mode: "inherit",
      });
    });

    it("maps Ctrl+C cancellation to cancelled instead of pull-failed", async () => {
      const exec = vi
        .fn<CommandExecutor>()
        .mockResolvedValue(makeResult({ exitCode: null, signal: "SIGINT" }));
      const client = createDockerClient(exec);

      const result = await client.pullImage(VALID_IMAGE_REF);

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.kind).toBe("cancelled");
      }
    });

    it("returns pull-failed with actionable hints on non-zero exit", async () => {
      const exec = vi
        .fn<CommandExecutor>()
        .mockResolvedValue(makeResult({ exitCode: 1 }));
      const client = createDockerClient(exec);

      const result = await client.pullImage(VALID_IMAGE_REF);

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.kind).toBe("pull-failed");
        expect(result.exitCode).toBe(1);
        expect(result.message).toContain("docker login");
        expect(result.message).toContain("--no-pull");
      }
    });
  });
});
