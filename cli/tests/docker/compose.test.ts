import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  buildComposeBaseArgs,
  createComposeClient,
  DEFAULT_COMPOSE_CHECK_TIMEOUT_MS,
  DEFAULT_COMPOSE_UP_TIMEOUT_MS,
} from "../../src/docker/compose.js";
import type {
  CommandExecResult,
  CommandExecutor,
} from "../../src/docker/exec.js";

function makeExecResult(
  overrides: Partial<CommandExecResult> = {},
): CommandExecResult {
  return {
    exitCode: 0,
    signal: null,
    stdout: "",
    stderr: "",
    timedOut: false,
    ...overrides,
  };
}

describe("createComposeClient", () => {
  const projectDir = path.resolve("tmp-scenario");

  it("checkCompose runs `docker compose version` and reports compose-unavailable on failure", async () => {
    const okExec = vi.fn<CommandExecutor>().mockResolvedValue(makeExecResult());
    expect(await createComposeClient(okExec).checkCompose()).toEqual({
      ok: true,
    });
    expect(okExec).toHaveBeenCalledWith("docker", ["compose", "version"], {
      mode: "capture-stderr",
      timeoutMs: DEFAULT_COMPOSE_CHECK_TIMEOUT_MS,
    });

    const failExec = vi.fn<CommandExecutor>().mockResolvedValue(
      makeExecResult({
        exitCode: 1,
        stderr: "docker: 'compose' is not a docker command.",
      }),
    );
    const failed = await createComposeClient(failExec).checkCompose();
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.kind).toBe("compose-unavailable");
      expect(failed.message).toContain("Compose v2");
    }
  });

  it("up defaults to --no-build with capture-stderr and switches to inherit when --build is set", async () => {
    const exec = vi.fn<CommandExecutor>().mockResolvedValue(makeExecResult());
    const client = createComposeClient(exec);

    expect(await client.up(projectDir)).toEqual({ ok: true });
    expect(exec).toHaveBeenCalledWith(
      "docker",
      [...buildComposeBaseArgs(projectDir), "up", "-d", "--no-build"],
      {
        mode: "capture-stderr",
        timeoutMs: DEFAULT_COMPOSE_UP_TIMEOUT_MS,
        cwd: projectDir,
      },
    );

    expect(await client.up(projectDir, { build: true })).toEqual({ ok: true });
    expect(exec).toHaveBeenLastCalledWith(
      "docker",
      [...buildComposeBaseArgs(projectDir), "up", "-d", "--build"],
      {
        mode: "inherit",
        cwd: projectDir,
      },
    );
  });

  it("up surfaces an actionable hint on port conflicts", async () => {
    const exec = vi.fn<CommandExecutor>().mockResolvedValue(
      makeExecResult({
        exitCode: 1,
        stderr: "Bind for 0.0.0.0:3001 failed: port is already allocated",
      }),
    );

    const result = await createComposeClient(exec).up(projectDir);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe("compose-failed");
      expect(result.message).toContain("rps down");
    }
  });

  it("down passes --remove-orphans and optionally -v for --volumes", async () => {
    const exec = vi.fn<CommandExecutor>().mockResolvedValue(makeExecResult());
    const client = createComposeClient(exec);

    expect(await client.down(projectDir)).toEqual({ ok: true });
    expect(exec).toHaveBeenCalledWith(
      "docker",
      [...buildComposeBaseArgs(projectDir), "down", "--remove-orphans"],
      expect.objectContaining({ mode: "capture-stderr", cwd: projectDir }),
    );

    expect(await client.down(projectDir, { volumes: true })).toEqual({
      ok: true,
    });
    expect(exec).toHaveBeenLastCalledWith(
      "docker",
      [...buildComposeBaseArgs(projectDir), "down", "--remove-orphans", "-v"],
      expect.objectContaining({ mode: "capture-stderr", cwd: projectDir }),
    );
  });

  it("isServiceRunning parses running services from stdout", async () => {
    const exec = vi
      .fn<CommandExecutor>()
      .mockResolvedValue(makeExecResult({ stdout: "app\npostgres\n" }));
    const client = createComposeClient(exec);

    expect(await client.isServiceRunning(projectDir, "app")).toEqual({
      ok: true,
      running: true,
    });
    expect(await client.isServiceRunning(projectDir, "worker")).toEqual({
      ok: true,
      running: false,
    });
  });

  it("getServiceLogs strips ANSI escapes and returns clean multi-line logs", async () => {
    const exec = vi.fn<CommandExecutor>().mockResolvedValue(
      makeExecResult({
        stdout: "\x1b[31mSyntaxError: unexpected token\x1b[0m\n  at server.js:4\n",
      }),
    );

    const result = await createComposeClient(exec).getServiceLogs(
      projectDir,
      "app",
      25,
    );
    expect(result).toEqual({
      ok: true,
      logs: "SyntaxError: unexpected token\n  at server.js:4",
    });
  });

  it("execService rejects unsafe service names, runs exec -T sh -c, and forwards exit code or cancellation", async () => {
    const exec = vi.fn<CommandExecutor>();
    const client = createComposeClient(exec);

    const bad = await client.execService(projectDir, "--privileged", "npm run repro");
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.kind).toBe("invalid-argument");
    expect(exec).not.toHaveBeenCalled();

    exec.mockResolvedValueOnce(makeExecResult({ exitCode: 1 }));
    const reproFailed = await client.execService(
      projectDir,
      "app",
      "npm run repro",
    );
    expect(exec).toHaveBeenCalledWith(
      "docker",
      [
        ...buildComposeBaseArgs(projectDir),
        "exec",
        "-T",
        "app",
        "sh",
        "-c",
        "npm run repro",
      ],
      { mode: "inherit", cwd: projectDir },
    );
    expect(reproFailed.ok).toBe(false);
    if (!reproFailed.ok) {
      expect(reproFailed.kind).toBe("compose-failed");
      expect(reproFailed.exitCode).toBe(1);
    }

    exec.mockResolvedValueOnce(
      makeExecResult({ exitCode: null, signal: "SIGINT" }),
    );
    const cancelled = await client.execService(
      projectDir,
      "app",
      "npm run repro",
    );
    expect(cancelled.ok).toBe(false);
    if (!cancelled.ok) {
      expect(cancelled.kind).toBe("cancelled");
    }
  });

  it("runOneShot runs isolated ephemeral container (--rm --no-deps --no-ports -T) and returns test exit codes directly", async () => {
    const exec = vi.fn<CommandExecutor>().mockResolvedValue(
      makeExecResult({
        exitCode: 1,
        stdout: "# tests 2\n# pass 1\n# fail 1\n",
      }),
    );
    const client = createComposeClient(exec);

    const res = await client.runOneShot(
      projectDir,
      "app",
      "timeout -k 2 30 node --test .grader/task-1.test.mjs",
      30_000,
    );

    expect(res).toEqual({
      ok: true,
      exitCode: 1,
      stdout: "# tests 2\n# pass 1\n# fail 1\n",
      stderr: "",
      timedOut: false,
    });
    expect(exec).toHaveBeenCalledWith(
      "docker",
      [
        ...buildComposeBaseArgs(projectDir),
        "run",
        "--rm",
        "--no-deps",
        "--no-ports",
        "-T",
        "app",
        "sh",
        "-c",
        "timeout -k 2 30 node --test .grader/task-1.test.mjs",
      ],
      expect.objectContaining({
        mode: "capture-output",
        timeoutMs: 35_000,
        cwd: projectDir,
        maxOutputBytes: 65_536,
      }),
    );
  });
});
