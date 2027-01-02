import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { formatManifestError } from "../../src/workspace/manifest.js";
import {
  DEFAULT_REGISTRY,
  formatScenarioInfo,
  runInfo,
} from "../../src/commands/info.js";

const VALID_YAML_BASE = `slug: clinic-appointment-hardening
title: "MedSlot: Atomic Appointment Booking"
version: "1.0.0"
difficulty: mid
timeboxMinutes: 60
xpReward: 150

stack:
  runtime: node
  framework: express
  orm: prisma
  database: sqlite
  frontend: react-vite
  testRunner: "node:test"

healthcheck:
  url: "http://localhost:3001/api/health"
  intervalMs: 1000
  timeoutMs: 30000

commands:
  dev: "npm run dev"
  repro: "npm run repro"
  testBaseline: "npm run test:baseline"
`;

const tempDirs: string[] = [];

async function createTempScenario(yamlContent?: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rp-cli-info-test-"));
  tempDirs.push(dir);
  if (yamlContent !== undefined) {
    await writeFile(path.join(dir, "assessment.yaml"), yamlContent, "utf8");
  }
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("runInfo", () => {
  it("loads a valid manifest and derives profile and default imageRef", async () => {
    const dir = await createTempScenario(VALID_YAML_BASE);

    const result = await runInfo({ dir });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.dir).toBe(path.resolve(dir));
    expect(result.data.manifestPath).toBe(
      path.join(path.resolve(dir), "assessment.yaml"),
    );
    expect(result.data.profile).toBe("express");
    expect(result.data.imageRef).toBe(
      `${DEFAULT_REGISTRY}/clinic-appointment-hardening:express-1.0.0`,
    );
    expect(result.data.manifest.slug).toBe("clinic-appointment-hardening");
    expect(result.data.manifest.xpReward).toBe(150);
  });

  it("uses custom --registry when manifest.image is omitted", async () => {
    const dir = await createTempScenario(VALID_YAML_BASE);

    const result = await runInfo({ dir, registry: "ghcr.io/custom-org/" });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.imageRef).toBe(
      "ghcr.io/custom-org/clinic-appointment-hardening:express-1.0.0",
    );
  });

  it("honors explicit manifest.image even when custom --registry is passed", async () => {
    const yamlWithImage = `${VALID_YAML_BASE}image: "registry.internal/team/clinic-appointment-hardening:express-1.0.0"\n`;
    const dir = await createTempScenario(yamlWithImage);

    const result = await runInfo({ dir, registry: "ghcr.io/other-org" });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.imageRef).toBe(
      "registry.internal/team/clinic-appointment-hardening:express-1.0.0",
    );
  });

  it("returns manifest not-found failure when assessment.yaml is missing", async () => {
    const dir = await createTempScenario();

    const result = await runInfo({ dir });

    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.stage).toBe("manifest");
    if (result.stage !== "manifest") return;
    expect(result.failure.kind).toBe("not-found");
    expect(result.failure.message).toContain("Manifest not found");
  });

  it("returns manifest invalid-manifest failure with field-level issues", async () => {
    const invalidYaml = `slug: INVALID SLUG
title: ""
version: "bad"
`;
    const dir = await createTempScenario(invalidYaml);

    const result = await runInfo({ dir });

    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.stage).toBe("manifest");
    if (result.stage !== "manifest") return;
    expect(result.failure.kind).toBe("invalid-manifest");
    expect(result.failure.issues?.length).toBeGreaterThan(0);

    const formatted = formatManifestError(result.failure);
    expect(formatted).toContain("  - slug:");
  });

  it("returns registry failure when --registry is blank and manifest.image is omitted", async () => {
    const dir = await createTempScenario(VALID_YAML_BASE);

    const result = await runInfo({ dir, registry: "   " });

    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.stage).toBe("registry");
    if (result.stage !== "registry") return;
    expect(result.message).toContain("Registry must be a non-empty string");
  });
});

describe("formatScenarioInfo", () => {
  it("omits optional Setup and Task Tests lines when not defined", async () => {
    const dir = await createTempScenario(VALID_YAML_BASE);
    const result = await runInfo({ dir });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const output = formatScenarioInfo(result.data);

    expect(output).toContain("MedSlot: Atomic Appointment Booking");
    expect(output).toContain("Slug:       clinic-appointment-hardening");
    expect(output).toContain("Timebox:    60 min");
    expect(output).toContain("Profile:    express");
    expect(output).toContain("Dev:        npm run dev");
    expect(output).toContain("Baseline:   npm run test:baseline");
    expect(output).not.toContain("Setup:");
    expect(output).not.toContain("Task Tests:");
    expect(output).not.toContain("undefined");
  });

  it("includes Setup and Task Tests lines when defined in manifest", async () => {
    const yamlWithOptionals = `${VALID_YAML_BASE}  setup: "npm run db:setup"\n  testTask: "npm run test:task"\n`;
    const dir = await createTempScenario(yamlWithOptionals);
    const result = await runInfo({ dir });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const output = formatScenarioInfo(result.data);

    expect(output).toContain("Setup:      npm run db:setup");
    expect(output).toContain("Task Tests: npm run test:task");
  });
});
