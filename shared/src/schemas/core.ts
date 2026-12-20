import { z } from "zod";

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SEMVER_REGEX = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export const slugSchema = z
  .string()
  .regex(
    SLUG_REGEX,
    "Slug must be lowercase kebab-case (e.g. 'ecommerce-sqlite-hardening')",
  );

export const versionSchema = z
  .string()
  .regex(
    SEMVER_REGEX,
    "Version must be strict semver MAJOR.MINOR.PATCH (e.g. '1.0.0')",
  );

export const difficultySchema = z.enum(["entry", "junior", "mid", "senior"]);

export const nonEmptyStringSchema = z
  .string()
  .trim()
  .min(1, "Must be a non-empty string");

export const positiveIntSchema = z
  .number()
  .int("Must be an integer")
  .positive("Must be a positive integer");

export const timeboxMinutesSchema = positiveIntSchema.default(60);

export const xpRewardSchema = positiveIntSchema;

export const httpUrlSchema = z
  .string()
  .url("Must be a valid URL")
  .refine((value) => {
    try {
      const { protocol } = new URL(value);
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  }, "URL must use http:// or https://");

export const healthcheckSchema = z
  .object({
    url: httpUrlSchema,
    intervalMs: positiveIntSchema.default(1000),
    timeoutMs: positiveIntSchema.default(30000),
  })
  .strict();

export const commandsSchema = z
  .object({
    dev: nonEmptyStringSchema,
    repro: nonEmptyStringSchema,
    testBaseline: nonEmptyStringSchema,
    setup: nonEmptyStringSchema.optional(),
    testTask: nonEmptyStringSchema.optional(),
  })
  .strict();

export type Difficulty = z.infer<typeof difficultySchema>;
export type HealthcheckConfig = z.infer<typeof healthcheckSchema>;
export type CommandsConfig = z.infer<typeof commandsSchema>;
