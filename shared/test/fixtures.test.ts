import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildImageRef,
  deriveStackProfile,
  parseAssessmentYaml,
  safeParseAssessmentYaml,
} from "../src/index.js";

const FIXTURES_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "fixtures",
);

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES_DIR, name), "utf8");
}

describe("YAML manifest fixtures", () => {
  it.each([
    {
      file: "valid-express.yaml",
      profile: "express",
      testRunner: "node:test",
      expectedImage:
        "ghcr.io/rp-studio/ecommerce-sqlite-hardening:express-1.0.0",
    },
    {
      file: "valid-nestjs.yaml",
      profile: "nestjs",
      testRunner: "jest",
      expectedImage:
        "ghcr.io/rp-studio/ecommerce-sqlite-hardening:nestjs-1.0.0",
    },
    {
      file: "valid-node-http.yaml",
      profile: "node-http",
      testRunner: "vitest",
      expectedImage:
        "ghcr.io/rp-studio/ecommerce-sqlite-hardening:node-http-1.0.0",
    },
    {
      file: "valid-dotnet.yaml",
      profile: "dotnet",
      testRunner: "dotnet-test",
      expectedImage:
        "ghcr.io/rp-studio/ecommerce-sqlite-hardening:dotnet-1.0.0",
    },
    {
      file: "valid-go.yaml",
      profile: "go",
      testRunner: "go-test",
      expectedImage: "ghcr.io/rp-studio/ecommerce-sqlite-hardening:go-1.0.0",
    },
  ])(
    "parses $file cleanly and derives profile '$profile'",
    ({ file, profile, testRunner, expectedImage }) => {
      const manifest = parseAssessmentYaml(readFixture(file));

      expect(deriveStackProfile(manifest.stack)).toBe(profile);
      expect(manifest.stack.frontend).toBe("react-vite");
      expect(manifest.stack.testRunner).toBe(testRunner);
      expect(manifest.timeboxMinutes).toBe(60);
      expect(buildImageRef(manifest, "ghcr.io/rp-studio")).toBe(expectedImage);
    },
  );

  it.each([
    { file: "invalid-missing-fields.yaml", expectedPath: "xpReward" },
    { file: "invalid-stack-mismatch.yaml", expectedPath: "stack" },
    { file: "invalid-image-tag.yaml", expectedPath: "image" },
    { file: "invalid-unknown-key.yaml", expectedPath: "" },
  ])(
    "rejects $file with structured issues",
    ({ file, expectedPath }) => {
      const result = safeParseAssessmentYaml(readFixture(file));

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues.length).toBeGreaterThan(0);
        if (expectedPath) {
          expect(
            result.issues.some((i) => i.path.startsWith(expectedPath)),
          ).toBe(true);
        }
      }
    },
  );
});
