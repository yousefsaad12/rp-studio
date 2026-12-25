import { buildImageRef } from "@rp-studio/shared";
import { describe, expect, it, vi } from "vitest";
import { createProgram, DEFAULT_REGISTRY } from "./cli.js";

describe("rp-studio-pack CLI", () => {
  it("parses pack subcommand with default argument and flags", async () => {
    const onPack = vi.fn();
    const program = createProgram({ onPack });
    program.exitOverride();

    await program.parseAsync(["node", "rp-studio-pack", "pack"]);

    expect(onPack).toHaveBeenCalledOnce();
    expect(onPack).toHaveBeenCalledWith({
      dir: ".",
      registry: DEFAULT_REGISTRY,
      dryRun: false,
      force: false,
      build: true,
      push: false,
    });
  });

  it("parses explicit [dir] and all flags including negated --no-build", async () => {
    const onPack = vi.fn();
    const program = createProgram({ onPack });
    program.exitOverride();

    await program.parseAsync([
      "node",
      "rp-studio-pack",
      "pack",
      "./scenarios/rate-limiter",
      "--registry",
      "ghcr.io/custom-org",
      "--dry-run",
      "--force",
      "--no-build",
      "--push",
    ]);

    expect(onPack).toHaveBeenCalledOnce();
    expect(onPack).toHaveBeenCalledWith({
      dir: "./scenarios/rate-limiter",
      registry: "ghcr.io/custom-org",
      dryRun: true,
      force: true,
      build: false,
      push: true,
    });
  });

  it("displays expected arguments and flags in pack --help", async () => {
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
      program.parseAsync(["node", "rp-studio-pack", "pack", "--help"]),
    ).rejects.toThrow("(outputHelp)");

    expect(stdout).toContain("[dir]");
    expect(stdout).toContain("--registry");
    expect(stdout).toContain("--dry-run");
    expect(stdout).toContain("--force");
    expect(stdout).toContain("--no-build");
    expect(stdout).toContain("--push");
  });

  it("resolves @rp-studio/shared workspace package at runtime", () => {
    const ref = buildImageRef(
      {
        slug: "smoke-test",
        version: "1.0.0",
        stack: {
          runtime: "node",
          framework: "express",
          database: "sqlite",
          orm: "prisma",
          frontend: "react-vite",
          testRunner: "vitest",
        },
      },
      DEFAULT_REGISTRY,
    );

    expect(ref).toBe("ghcr.io/rp-studio/smoke-test:express-1.0.0");
  });
});
