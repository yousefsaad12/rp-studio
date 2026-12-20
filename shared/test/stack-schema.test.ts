import { describe, expect, it } from "vitest";
import { deriveStackProfile, stackSchema } from "../src/schemas/stack.js";

describe("stackSchema", () => {
  it("parses all 5 primary profiles and infers default frontend and testRunner", () => {
    const cases = [
      {
        input: {
          runtime: "node",
          framework: "express",
          orm: "prisma",
          database: "sqlite",
        },
        expectedRunner: "node:test",
        expectedProfile: "express",
      },
      {
        input: {
          runtime: "node",
          framework: "nestjs",
          orm: "prisma",
          database: "sqlite",
        },
        expectedRunner: "jest",
        expectedProfile: "nestjs",
      },
      {
        input: {
          runtime: "node",
          framework: "node-http",
          orm: "prisma",
          database: "sqlite",
        },
        expectedRunner: "node:test",
        expectedProfile: "node-http",
      },
      {
        input: {
          runtime: "dotnet",
          framework: "dotnet",
          orm: "ef-core",
          database: "sqlite",
        },
        expectedRunner: "dotnet-test",
        expectedProfile: "dotnet",
      },
      {
        input: {
          runtime: "go",
          framework: "net-http",
          orm: "sqlc",
          database: "sqlite",
        },
        expectedRunner: "go-test",
        expectedProfile: "go",
      },
    ];

    for (const { input, expectedRunner, expectedProfile } of cases) {
      const parsed = stackSchema.parse(input);
      expect(parsed.frontend).toBe("react-vite");
      expect(parsed.testRunner).toBe(expectedRunner);
      expect(deriveStackProfile(parsed)).toBe(expectedProfile);
    }
  });

  it("maps all allowed Go frameworks and ORMs to the 'go' profile", () => {
    for (const framework of ["net-http", "chi", "gin"] as const) {
      for (const orm of ["sqlc", "gorm", "database-sql"] as const) {
        const parsed = stackSchema.parse({
          runtime: "go",
          framework,
          orm,
          database: "sqlite",
        });
        expect(parsed.testRunner).toBe("go-test");
        expect(deriveStackProfile(parsed)).toBe("go");
      }
    }
  });

  it("accepts non-default allowed testRunners for Node profiles", () => {
    expect(
      stackSchema.parse({
        runtime: "node",
        framework: "express",
        orm: "prisma",
        database: "sqlite",
        testRunner: "vitest",
      }).testRunner,
    ).toBe("vitest");

    expect(
      stackSchema.parse({
        runtime: "node",
        framework: "nestjs",
        orm: "prisma",
        database: "sqlite",
        testRunner: "vitest",
      }).testRunner,
    ).toBe("vitest");
  });

  it("rejects mismatched runtime/framework/orm/testRunner combinations", () => {
    const invalidStacks = [
      // dotnet only allows ef-core and dotnet-test
      {
        runtime: "dotnet",
        framework: "dotnet",
        orm: "dapper",
        database: "sqlite",
      },
      {
        runtime: "dotnet",
        framework: "dotnet",
        orm: "ef-core",
        database: "sqlite",
        testRunner: "jest",
      },
      // go + prisma
      {
        runtime: "go",
        framework: "net-http",
        orm: "prisma",
        database: "sqlite",
      },
      // node + ef-core
      {
        runtime: "node",
        framework: "express",
        orm: "ef-core",
        database: "sqlite",
      },
      // nestjs does not allow node:test
      {
        runtime: "node",
        framework: "nestjs",
        orm: "prisma",
        database: "sqlite",
        testRunner: "node:test",
      },
      // postgres not enabled in M1
      {
        runtime: "node",
        framework: "express",
        orm: "prisma",
        database: "postgres",
      },
    ];

    for (const bad of invalidStacks) {
      expect(stackSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("rejects unknown keys inside stack", () => {
    expect(
      stackSchema.safeParse({
        runtime: "node",
        framework: "express",
        orm: "prisma",
        database: "sqlite",
        test_runner: "node:test",
      }).success,
    ).toBe(false);
  });
});
