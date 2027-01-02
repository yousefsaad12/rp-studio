import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createProgram } from "../src/cli.js";

const VALID_YAML = `slug: smoke-scenario
title: "Smoke Test Scenario"
version: "1.2.3"
difficulty: junior
timeboxMinutes: 45
xpReward: 100

stack:
  runtime: go
  framework: chi
  orm: sqlc
  database: sqlite
  frontend: react-vite
  testRunner: go-test

healthcheck:
  url: "http://localhost:8080/health"
  intervalMs: 1000
  timeoutMs: 15000

commands:
  dev: "go run ./cmd/server"
  repro: "go run ./cmd/repro"
  testBaseline: "go test ./..."
`;

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rp-cli-smoke-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  process.exitCode = undefined;
  vi.restoreAllMocks();
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("rps CLI", () => {
  it("displays version matching package.json", async () => {
    let stdout = "";
    const program = createProgram();
    program.exitOverride();
    program.configureOutput({
      writeOut: (str) => {
        stdout += str;
      },
      writeErr: () => {},
    });

    await expect(
      program.parseAsync(["node", "rps", "--version"]),
    ).rejects.toThrow();

    expect(stdout.trim()).toBe("0.1.0");
  });

  it("displays expected arguments and flags in info --help", async () => {
    let stdout = "";
    const program = createProgram();
    for (const cmd of [program, ...program.commands]) {
      cmd.exitOverride();
      cmd.configureOutput({
        writeOut: (str) => {
          stdout += str;
        },
        writeErr: () => {},
      });
    }

    await expect(
      program.parseAsync(["node", "rps", "info", "--help"]),
    ).rejects.toThrow("(outputHelp)");

    expect(stdout).toContain("[dir]");
    expect(stdout).toContain("--json");
    expect(stdout).toContain("--registry");
  });

  it("displays expected arguments and flags in pull --help without colliding with root --version", async () => {
    let stdout = "";
    const program = createProgram();
    for (const cmd of [program, ...program.commands]) {
      cmd.exitOverride();
      cmd.configureOutput({
        writeOut: (str) => {
          stdout += str;
        },
        writeErr: () => {},
      });
    }

    await expect(
      program.parseAsync(["node", "rps", "pull", "--help"]),
    ).rejects.toThrow("(outputHelp)");

    expect(stdout).toContain("<slug>");
    expect(stdout).toContain("--stack <stack>");
    expect(stdout).toContain("--version <semver>");
    expect(stdout).toContain("--dir <path>");
    expect(stdout).toContain("--registry <url>");
    expect(stdout).toContain("--no-pull");
    expect(stdout).toContain("--force");
  });

  it("displays expected flags in diff, reset, up, down, repro, test, and report --help", async () => {
    for (const [subcmd, expectedFlags] of [
      ["diff", ["[dir]", "--stat", "--json"]],
      ["reset", ["[dir]", "-y, --yes"]],
      ["up", ["[dir]", "--build"]],
      ["down", ["[dir]", "-v, --volumes"]],
      ["repro", ["[dir]"]],
      ["test", ["[dir]", "--json", "--timeout <ms>"]],
      ["report", ["[dir]", "--json"]],
    ] as const) {
      let stdout = "";
      const program = createProgram();
      for (const cmd of [program, ...program.commands]) {
        cmd.exitOverride();
        cmd.configureOutput({
          writeOut: (str) => {
            stdout += str;
          },
          writeErr: () => {},
        });
      }

      await expect(
        program.parseAsync(["node", "rps", subcmd, "--help"]),
      ).rejects.toThrow("(outputHelp)");

      for (const flag of expectedFlags) {
        expect(stdout).toContain(flag);
      }
    }
  });

  it("prints clean JSON to stdout when --json is passed", async () => {
    const dir = await createTempDir();
    await writeFile(path.join(dir, "assessment.yaml"), VALID_YAML, "utf8");

    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const program = createProgram();
    program.exitOverride();

    await program.parseAsync([
      "node",
      "rp",
      "info",
      dir,
      "--json",
      "--registry",
      "ghcr.io/test-org",
    ]);

    expect(errSpy).not.toHaveBeenCalled();
    expect(process.exitCode).toBeUndefined();
    expect(logSpy).toHaveBeenCalledOnce();

    const parsed: unknown = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
    expect(parsed).toMatchObject({
      profile: "go",
      imageRef: "ghcr.io/test-org/smoke-scenario:go-1.2.3",
      manifest: {
        slug: "smoke-scenario",
        title: "Smoke Test Scenario",
        version: "1.2.3",
      },
    });
  });

  it("prints error to stderr and sets process.exitCode = 1 for missing manifest", async () => {
    const dir = await createTempDir();

    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const program = createProgram();
    program.exitOverride();

    await program.parseAsync(["node", "rps", "info", dir]);

    expect(logSpy).not.toHaveBeenCalled();
    expect(errSpy).toHaveBeenCalledOnce();
    expect(String(errSpy.mock.calls[0]?.[0])).toContain("Manifest not found");
    expect(process.exitCode).toBe(1);
  });
});
