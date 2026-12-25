import { describe, expect, it, vi } from "vitest";
import { createDockerRunner, type CommandExecutor } from "./docker.js";

describe("createDockerRunner", () => {
  it("runs `docker info` with stdio: ignore for checkDaemon()", async () => {
    const exec = vi.fn<CommandExecutor>().mockResolvedValue({ exitCode: 0 });
    const docker = createDockerRunner(exec);

    const result = await docker.checkDaemon();

    expect(result).toEqual({ ok: true });
    expect(exec).toHaveBeenCalledOnce();
    expect(exec).toHaveBeenCalledWith("docker", ["info"], { stdio: "ignore" });
  });

  it("returns docker-not-installed when docker binary is missing (ENOENT)", async () => {
    const exec = vi.fn<CommandExecutor>().mockResolvedValue({
      exitCode: null,
      errorCode: "ENOENT",
      errorMessage: "spawn docker ENOENT",
    });
    const docker = createDockerRunner(exec);

    const result = await docker.checkDaemon();

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.kind).toBe("docker-not-installed");
    expect(result.message).toContain("--no-build");
  });

  it("returns daemon-unavailable when `docker info` exits non-zero", async () => {
    const exec = vi.fn<CommandExecutor>().mockResolvedValue({ exitCode: 1 });
    const docker = createDockerRunner(exec);

    const result = await docker.checkDaemon();

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.kind).toBe("daemon-unavailable");
    expect(result.exitCode).toBe(1);
    expect(result.message).toContain("Docker daemon");
  });

  it("passes exact arg array to `docker build` with stdio: inherit (no shell interpolation)", async () => {
    const exec = vi.fn<CommandExecutor>().mockResolvedValue({ exitCode: 0 });
    const docker = createDockerRunner(exec);
    const dirWithSpaces = "D:\\rp-studio\\scenarios\\my scenario; echo pwned";
    const imageRef = "ghcr.io/rp-studio/orders:express-1.0.0";

    const result = await docker.buildImage(dirWithSpaces, imageRef);

    expect(result).toEqual({ ok: true });
    expect(exec).toHaveBeenCalledOnce();
    expect(exec).toHaveBeenCalledWith(
      "docker",
      ["build", "-t", imageRef, dirWithSpaces],
      { stdio: "inherit" },
    );
  });

  it("returns build-failed with exitCode when `docker build` fails", async () => {
    const exec = vi.fn<CommandExecutor>().mockResolvedValue({ exitCode: 2 });
    const docker = createDockerRunner(exec);

    const result = await docker.buildImage(
      "/tmp/scenario",
      "ghcr.io/rp-studio/orders:express-1.0.0",
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.kind).toBe("build-failed");
    expect(result.exitCode).toBe(2);
    expect(result.message).toContain("exit code 2");
  });

  it("passes exact arg array to `docker push` with stdio: inherit", async () => {
    const exec = vi.fn<CommandExecutor>().mockResolvedValue({ exitCode: 0 });
    const docker = createDockerRunner(exec);
    const imageRef = "ghcr.io/yousefsaad12/orders:express-1.0.0";

    const result = await docker.pushImage(imageRef);

    expect(result).toEqual({ ok: true });
    expect(exec).toHaveBeenCalledOnce();
    expect(exec).toHaveBeenCalledWith("docker", ["push", imageRef], {
      stdio: "inherit",
    });
  });

  it("returns push-failed with docker login hint when `docker push` fails", async () => {
    const exec = vi.fn<CommandExecutor>().mockResolvedValue({ exitCode: 1 });
    const docker = createDockerRunner(exec);

    const result = await docker.pushImage(
      "ghcr.io/yousefsaad12/orders:express-1.0.0",
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.kind).toBe("push-failed");
    expect(result.exitCode).toBe(1);
    expect(result.message).toContain("docker login");
  });
});
