import { describe, expect, it } from "vitest";
import {
  commandsSchema,
  difficultySchema,
  healthcheckSchema,
  nonEmptyStringSchema,
  positiveIntSchema,
  slugSchema,
  timeboxMinutesSchema,
  versionSchema,
} from "../src/schemas/core.js";

describe("core schemas", () => {
  describe("slugSchema", () => {
    it("accepts valid kebab-case slugs", () => {
      expect(slugSchema.parse("ecommerce-sqlite-hardening")).toBe(
        "ecommerce-sqlite-hardening",
      );
      expect(slugSchema.parse("api2")).toBe("api2");
    });

    it("rejects uppercase, spaces, underscores, and leading/trailing hyphens", () => {
      for (const bad of [
        "",
        "My-Slug",
        "bad_slug",
        "bad slug",
        "-leading",
        "trailing-",
        "double--hyphen",
      ]) {
        expect(slugSchema.safeParse(bad).success).toBe(false);
      }
    });
  });

  describe("versionSchema", () => {
    it("accepts strict MAJOR.MINOR.PATCH semver", () => {
      expect(versionSchema.parse("0.1.0")).toBe("0.1.0");
      expect(versionSchema.parse("12.3.45")).toBe("12.3.45");
    });

    it("rejects non-semver strings and leading zeros", () => {
      for (const bad of ["v1.0.0", "1.0", "1.0.0.0", "01.0.0", "1.02.0", ""]) {
        expect(versionSchema.safeParse(bad).success).toBe(false);
      }
    });
  });

  describe("difficultySchema", () => {
    it("accepts allowed difficulty levels", () => {
      for (const level of ["entry", "junior", "mid", "senior"]) {
        expect(difficultySchema.parse(level)).toBe(level);
      }
    });

    it("rejects unknown levels", () => {
      expect(difficultySchema.safeParse("hard").success).toBe(false);
    });
  });

  describe("nonEmptyStringSchema & numeric schemas", () => {
    it("trims valid strings and rejects whitespace-only strings", () => {
      expect(nonEmptyStringSchema.parse("  ShopLite  ")).toBe("ShopLite");
      expect(nonEmptyStringSchema.safeParse("").success).toBe(false);
      expect(nonEmptyStringSchema.safeParse("   ").success).toBe(false);
    });

    it("enforces positive integers and defaults timeboxMinutes to 60", () => {
      expect(positiveIntSchema.parse(150)).toBe(150);
      expect(timeboxMinutesSchema.parse(undefined)).toBe(60);
      expect(timeboxMinutesSchema.parse(45)).toBe(45);

      for (const bad of [0, -5, 1.5, NaN]) {
        expect(positiveIntSchema.safeParse(bad).success).toBe(false);
      }
    });
  });

  describe("healthcheckSchema", () => {
    it("applies defaults when optional fields are omitted", () => {
      const parsed = healthcheckSchema.parse({
        url: "http://localhost:3001/api/health",
      });
      expect(parsed).toEqual({
        url: "http://localhost:3001/api/health",
        intervalMs: 1000,
        timeoutMs: 30000,
      });
    });

    it("rejects non-http(s) URLs and unknown keys", () => {
      expect(
        healthcheckSchema.safeParse({ url: "ftp://example.com/health" })
          .success,
      ).toBe(false);
      expect(
        healthcheckSchema.safeParse({ url: "javascript:alert(1)" }).success,
      ).toBe(false);
      expect(
        healthcheckSchema.safeParse({
          url: "http://localhost:3001/api/health",
          interval_ms: 500,
        }).success,
      ).toBe(false);
    });
  });

  describe("commandsSchema", () => {
    it("accepts required commands with optional setup and testTask", () => {
      const parsed = commandsSchema.parse({
        dev: "npm run dev",
        repro: "npm run repro",
        testBaseline: "npm run test:baseline",
      });
      expect(parsed).toEqual({
        dev: "npm run dev",
        repro: "npm run repro",
        testBaseline: "npm run test:baseline",
      });
    });

    it("rejects missing required fields, whitespace values, and unknown keys", () => {
      expect(
        commandsSchema.safeParse({
          dev: "   ",
          repro: "npm run repro",
          testBaseline: "npm run test:baseline",
        }).success,
      ).toBe(false);

      expect(
        commandsSchema.safeParse({
          dev: "npm run dev",
          repro: "npm run repro",
          testBaseline: "npm run test:baseline",
          test_task: "npm run test:task",
        }).success,
      ).toBe(false);
    });
  });
});
