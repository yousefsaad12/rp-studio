import { parse as parseYaml } from "yaml";
import { z } from "zod";
import {
  commandsSchema,
  difficultySchema,
  healthcheckSchema,
  nonEmptyStringSchema,
  slugSchema,
  timeboxMinutesSchema,
  versionSchema,
  xpRewardSchema,
} from "./core.js";
import { deriveStackProfile, stackSchema } from "./stack.js";

function splitImageRef(image: string): { repo: string; tag: string } | null {
  const lastColon = image.lastIndexOf(":");
  const lastSlash = image.lastIndexOf("/");
  if (lastColon === -1 || lastColon < lastSlash) {
    return null;
  }

  const repo = image.slice(0, lastColon);
  const tag = image.slice(lastColon + 1);
  if (!repo || !tag) {
    return null;
  }

  return { repo, tag };
}

export const assessmentSchema = z
  .object({
    slug: slugSchema,
    title: nonEmptyStringSchema,
    version: versionSchema,
    difficulty: difficultySchema,
    timeboxMinutes: timeboxMinutesSchema,
    xpReward: xpRewardSchema,
    stack: stackSchema,
    image: nonEmptyStringSchema.optional(),
    healthcheck: healthcheckSchema,
    commands: commandsSchema,
  })
  .strict()
  .superRefine((data, ctx) => {
    if (!data.image) return;

    const parts = splitImageRef(data.image);
    if (!parts) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["image"],
        message: "Image must be in '<repository>:<tag>' format",
      });
      return;
    }

    const repoMatches =
      parts.repo === data.slug || parts.repo.endsWith(`/${data.slug}`);
    if (!repoMatches) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["image"],
        message: `Image repository '${parts.repo}' must match slug '${data.slug}'`,
      });
    }

    const expectedTag = `${deriveStackProfile(data.stack)}-${data.version}`;
    if (parts.tag !== expectedTag) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["image"],
        message: `Image tag '${parts.tag}' must equal '${expectedTag}'`,
      });
    }
  });

export type AssessmentManifest = z.infer<typeof assessmentSchema>;

export function buildImageRef(
  manifest: Pick<AssessmentManifest, "slug" | "version" | "stack">,
  registry: string,
): string {
  const normalizedRegistry = registry.trim().replace(/\/+$/, "");
  if (!normalizedRegistry) {
    throw new Error("Registry must be a non-empty string");
  }

  const profile = deriveStackProfile(manifest.stack);
  return `${normalizedRegistry}/${manifest.slug}:${profile}-${manifest.version}`;
}

export interface AssessmentParseIssue {
  path: string;
  message: string;
}

export type SafeParseAssessmentResult =
  | { ok: true; data: AssessmentManifest }
  | { ok: false; issues: AssessmentParseIssue[] };

export function parseAssessmentYaml(yamlText: string): AssessmentManifest {
  const raw: unknown = parseYaml(yamlText);
  return assessmentSchema.parse(raw);
}

export function safeParseAssessmentYaml(
  yamlText: string,
): SafeParseAssessmentResult {
  let raw: unknown;
  try {
    raw = parseYaml(yamlText);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid YAML syntax";
    return { ok: false, issues: [{ path: "", message }] };
  }

  const result = assessmentSchema.safeParse(raw);
  if (!result.success) {
    return {
      ok: false,
      issues: result.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    };
  }

  return { ok: true, data: result.data };
}
