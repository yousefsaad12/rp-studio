import { describe, expect, it } from "vitest";
import {
  assessmentSchema,
  buildImageRef,
  parseAssessmentYaml,
  safeParseAssessmentYaml,
} from "../src/schemas/assessment.js";

const VALID_YAML = `
slug: ecommerce-sqlite-hardening
title: "ShopLite: SQL Indexing & Atomic Checkout"
version: "1.0.0"
difficulty: mid
xpReward: 150

stack:
  runtime: node
  framework: express
  orm: prisma
  database: sqlite

healthcheck:
  url: "http://localhost:3001/api/health"

commands:
  dev: "npm run dev"
  repro: "npm run repro"
  testBaseline: "npm run test:baseline"
`;

describe("assessmentSchema & YAML parser", () => {
  it("parses valid YAML and populates defaults", () => {
    const manifest = parseAssessmentYaml(VALID_YAML);

    expect(manifest.timeboxMinutes).toBe(60);
    expect(manifest.stack.frontend).toBe("react-vite");
    expect(manifest.stack.testRunner).toBe("node:test");
    expect(manifest.healthcheck.intervalMs).toBe(1000);
    expect(manifest.healthcheck.timeoutMs).toBe(30000);
  });

  it("builds normalized image refs and strips trailing slashes", () => {
    const manifest = parseAssessmentYaml(VALID_YAML);

    expect(buildImageRef(manifest, "ghcr.io/rp-studio")).toBe(
      "ghcr.io/rp-studio/ecommerce-sqlite-hardening:express-1.0.0",
    );
    expect(buildImageRef(manifest, "ghcr.io/rp-studio///")).toBe(
      "ghcr.io/rp-studio/ecommerce-sqlite-hardening:express-1.0.0",
    );
    expect(() => buildImageRef(manifest, "   ")).toThrow();
  });

  it("accepts valid image refs including registries with ports and bare repo names", () => {
    const base = parseAssessmentYaml(VALID_YAML);

    for (const image of [
      "ghcr.io/rp-studio/ecommerce-sqlite-hardening:express-1.0.0",
      "localhost:5000/rp-studio/ecommerce-sqlite-hardening:express-1.0.0",
      "ecommerce-sqlite-hardening:express-1.0.0",
    ]) {
      expect(assessmentSchema.safeParse({ ...base, image }).success).toBe(true);
    }
  });

  it("rejects mismatched or malformed image refs with a field-level error on 'image'", () => {
    const base = parseAssessmentYaml(VALID_YAML);

    const invalidImages = [
      "localhost:5000/ecommerce-sqlite-hardening", // missing tag
      "ghcr.io/rp-studio/wrong-slug:express-1.0.0", // wrong slug
      "ghcr.io/rp-studio/ecommerce-sqlite-hardening:nestjs-1.0.0", // wrong profile
      "ghcr.io/rp-studio/ecommerce-sqlite-hardening:express-2.0.0", // wrong version
    ];

    for (const image of invalidImages) {
      const result = assessmentSchema.safeParse({ ...base, image });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.some((i) => i.path[0] === "image")).toBe(
          true,
        );
      }
    }
  });

  it("rejects unknown keys at root level", () => {
    const result = safeParseAssessmentYaml(`${VALID_YAML}\nxp_reward: 150\n`);
    expect(result.ok).toBe(false);
  });

  it("returns structured issues on malformed YAML syntax", () => {
    const result = safeParseAssessmentYaml("slug: [unclosed");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.length).toBeGreaterThan(0);
    }
  });
});
