import { describe, expect, it } from "vitest";
import { DEFAULT_REGISTRY } from "../../src/lib/constants.js";
import {
  createRegistryScenarioFetcher,
  DEFAULT_SCENARIO_VERSION,
  isStackProfile,
  VALID_STACK_PROFILES,
} from "../../src/workspace/fetcher.js";

describe("isStackProfile", () => {
  it("accepts all 5 supported stack profiles", () => {
    expect(VALID_STACK_PROFILES).toEqual([
      "express",
      "nestjs",
      "node-http",
      "dotnet",
      "go",
    ]);
    for (const profile of VALID_STACK_PROFILES) {
      expect(isStackProfile(profile)).toBe(true);
    }
  });

  it("rejects unknown stacks and Object.prototype keys", () => {
    expect(isStackProfile("python")).toBe(false);
    expect(isStackProfile("EXPRESS")).toBe(false);
    expect(isStackProfile("toString")).toBe(false);
    expect(isStackProfile("constructor")).toBe(false);
    expect(isStackProfile("__proto__")).toBe(false);
  });
});

describe("createRegistryScenarioFetcher", () => {
  const fetcher = createRegistryScenarioFetcher();

  it("resolves valid slug + stack with default version and registry", async () => {
    const result = await fetcher.resolve({
      slug: "clinic-appointment-hardening",
      stack: "express",
    });

    expect(result).toEqual({
      ok: true,
      scenario: {
        slug: "clinic-appointment-hardening",
        stack: "express",
        version: DEFAULT_SCENARIO_VERSION,
        imageRef: `${DEFAULT_REGISTRY}/clinic-appointment-hardening:express-1.0.0`,
      },
    });
  });

  it("trims inputs, strips trailing slashes, and supports custom registry with port", async () => {
    const result = await fetcher.resolve({
      slug: "  orders-race-fix  ",
      stack: "  go ",
      version: " 2.3.4 ",
      registry: "  localhost:5000/team-a/rp-studio///  ",
    });

    expect(result).toEqual({
      ok: true,
      scenario: {
        slug: "orders-race-fix",
        stack: "go",
        version: "2.3.4",
        imageRef: "localhost:5000/team-a/rp-studio/orders-race-fix:go-2.3.4",
      },
    });
  });

  it("accepts a custom defaultRegistry configured on the factory", async () => {
    const customFetcher = createRegistryScenarioFetcher("registry.internal/rp");
    const result = await customFetcher.resolve({
      slug: "clinic-appointment-hardening",
      stack: "dotnet",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.scenario.imageRef).toBe(
      "registry.internal/rp/clinic-appointment-hardening:dotnet-1.0.0",
    );
  });

  it("rejects malformed or path-traversal slugs", async () => {
    const badSlugs = [
      "",
      "   ",
      "../etc/passwd",
      "Clinic_App",
      "--privileged",
      "foo/bar",
      "foo:latest",
    ];

    for (const slug of badSlugs) {
      const result = await fetcher.resolve({ slug, stack: "express" });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.kind).toBe("invalid-slug");
    }
  });

  it("rejects unsupported stacks and lists allowed options", async () => {
    const result = await fetcher.resolve({
      slug: "clinic-appointment-hardening",
      stack: "django",
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.kind).toBe("invalid-stack");
    expect(result.message).toContain("express, nestjs, node-http, dotnet, go");
  });

  it("fails closed when version is explicitly empty or non-semver", async () => {
    const badVersions = ["", "   ", "1.0", "v1.0.0", "latest", "1.0.0-alpha"];

    for (const version of badVersions) {
      const result = await fetcher.resolve({
        slug: "clinic-appointment-hardening",
        stack: "express",
        version,
      });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.kind).toBe("invalid-version");
    }
  });

  it("rejects empty, scheme-prefixed, argument-injected, uppercase, or malformed registries", async () => {
    const badRegistries = [
      "",
      "   ",
      "///",
      "https://ghcr.io/rp-studio",
      "--all-tags",
      "-v",
      "ghcr.io/RP-Studio",
      "ghcr.io/rp-studio/../evil",
      "ghcr.io/rp-studio:evil",
      "ghcr.io/rp-studio@sha256:abcdef",
      "ghcr.io/rp-studio && whoami",
      "localhost:0/rp-studio",
      "localhost:99999/rp-studio",
      "ghcr.io//rp-studio",
    ];

    for (const registry of badRegistries) {
      const result = await fetcher.resolve({
        slug: "clinic-appointment-hardening",
        stack: "express",
        registry,
      });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.kind).toBe("invalid-registry");
    }
  });

  it("returns actionable message when registry includes URL scheme", async () => {
    const result = await fetcher.resolve({
      slug: "clinic-appointment-hardening",
      stack: "express",
      registry: "https://ghcr.io/rp-studio",
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.kind).toBe("invalid-registry");
    expect(result.message).toContain("http://");
  });
});
