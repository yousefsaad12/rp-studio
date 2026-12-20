import { z } from "zod";

export type StackProfile = "express" | "nestjs" | "node-http" | "dotnet" | "go";

const baseStackFields = {
  database: z.literal("sqlite"),
  frontend: z.literal("react-vite").default("react-vite"),
};

const expressStackSchema = z
  .object({
    runtime: z.literal("node"),
    framework: z.literal("express"),
    orm: z.literal("prisma"),
    ...baseStackFields,
    testRunner: z.enum(["node:test", "vitest", "jest"]).default("node:test"),
  })
  .strict();

const nestjsStackSchema = z
  .object({
    runtime: z.literal("node"),
    framework: z.literal("nestjs"),
    orm: z.literal("prisma"),
    ...baseStackFields,
    testRunner: z.enum(["jest", "vitest"]).default("jest"),
  })
  .strict();

const nodeHttpStackSchema = z
  .object({
    runtime: z.literal("node"),
    framework: z.literal("node-http"),
    orm: z.literal("prisma"),
    ...baseStackFields,
    testRunner: z.enum(["node:test", "vitest", "jest"]).default("node:test"),
  })
  .strict();

const dotnetStackSchema = z
  .object({
    runtime: z.literal("dotnet"),
    framework: z.literal("dotnet"),
    orm: z.literal("ef-core"),
    ...baseStackFields,
    testRunner: z.literal("dotnet-test").default("dotnet-test"),
  })
  .strict();

const goStackSchema = z
  .object({
    runtime: z.literal("go"),
    framework: z.enum(["net-http", "chi", "gin"]),
    orm: z.enum(["sqlc", "gorm", "database-sql"]),
    ...baseStackFields,
    testRunner: z.literal("go-test").default("go-test"),
  })
  .strict();

export const stackSchema = z.union([
  expressStackSchema,
  nestjsStackSchema,
  nodeHttpStackSchema,
  dotnetStackSchema,
  goStackSchema,
]);

export type StackConfig = z.infer<typeof stackSchema>;

export function deriveStackProfile(stack: StackConfig): StackProfile {
  if (stack.runtime === "dotnet") return "dotnet";
  if (stack.runtime === "go") return "go";
  return stack.framework;
}
