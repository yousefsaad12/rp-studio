import {
  slugSchema,
  versionSchema,
  type StackProfile,
} from "@rp-studio/shared";
import { DEFAULT_REGISTRY } from "../lib/constants.js";

export const DEFAULT_SCENARIO_VERSION = "1.0.0";

const STACK_PROFILE_MAP: Record<StackProfile, true> = {
  express: true,
  nestjs: true,
  "node-http": true,
  dotnet: true,
  go: true,
};

export const VALID_STACK_PROFILES: readonly StackProfile[] = [
  "express",
  "nestjs",
  "node-http",
  "dotnet",
  "go",
];

export function isStackProfile(value: string): value is StackProfile {
  return Object.prototype.hasOwnProperty.call(STACK_PROFILE_MAP, value);
}

export interface FetchScenarioRequest {
  slug: string;
  stack: string;
  version?: string;
  registry?: string;
}

export interface ResolvedScenario {
  slug: string;
  stack: StackProfile;
  version: string;
  imageRef: string;
}

export type FetchScenarioFailureKind =
  | "invalid-slug"
  | "invalid-stack"
  | "invalid-version"
  | "invalid-registry";

export interface FetchScenarioSuccess {
  ok: true;
  scenario: ResolvedScenario;
}

export interface FetchScenarioFailure {
  ok: false;
  kind: FetchScenarioFailureKind;
  message: string;
}

export type FetchScenarioResult = FetchScenarioSuccess | FetchScenarioFailure;

export interface ScenarioFetcher {
  resolve(request: FetchScenarioRequest): Promise<FetchScenarioResult>;
}

const REGISTRY_HOST_SEGMENT_REGEX =
  /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?(?::([0-9]{1,5}))?$/;
const REGISTRY_PATH_SEGMENT_REGEX = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;

type NormalizeRegistryResult =
  | { ok: true; value: string }
  | { ok: false; message: string };

function normalizeAndValidateRegistry(raw: string): NormalizeRegistryResult {
  const trimmed = raw.trim().replace(/\/+$/, "");

  if (!trimmed) {
    return {
      ok: false,
      message: "Registry must be a non-empty string (e.g. 'ghcr.io/rp-studio').",
    };
  }

  if (trimmed.includes("://")) {
    return {
      ok: false,
      message:
        "Registry must not include a URL scheme like 'http://' or 'https://' (e.g. use 'ghcr.io/rp-studio').",
    };
  }

  if (trimmed.startsWith("-")) {
    return {
      ok: false,
      message: `Invalid registry '${trimmed}': must not start with '-'.`,
    };
  }

  const segments = trimmed.split("/");
  const [hostSegment, ...pathSegments] = segments;

  if (!hostSegment || hostSegment.includes("..")) {
    return {
      ok: false,
      message: `Invalid registry '${trimmed}': host segment is malformed.`,
    };
  }

  const hostMatch = REGISTRY_HOST_SEGMENT_REGEX.exec(hostSegment);
  if (!hostMatch) {
    return {
      ok: false,
      message: `Invalid registry '${trimmed}': must be lowercase alphanumeric host/namespace (optional ':port', e.g. 'ghcr.io/rp-studio').`,
    };
  }

  const portStr = hostMatch[1];
  if (portStr !== undefined) {
    const port = Number(portStr);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return {
        ok: false,
        message: `Invalid registry '${trimmed}': port '${portStr}' must be between 1 and 65535.`,
      };
    }
  }

  for (const segment of pathSegments) {
    if (
      !segment ||
      segment.includes("..") ||
      !REGISTRY_PATH_SEGMENT_REGEX.test(segment)
    ) {
      return {
        ok: false,
        message: `Invalid registry '${trimmed}': path segment '${segment}' must be lowercase alphanumeric (no '..', spaces, or special characters).`,
      };
    }
  }

  return { ok: true, value: trimmed };
}

export function createRegistryScenarioFetcher(
  defaultRegistry: string = DEFAULT_REGISTRY,
): ScenarioFetcher {
  return {
    async resolve(request: FetchScenarioRequest): Promise<FetchScenarioResult> {
      const slugTrimmed = request.slug.trim();
      const slugParsed = slugSchema.safeParse(slugTrimmed);
      if (!slugParsed.success) {
        return {
          ok: false,
          kind: "invalid-slug",
          message:
            slugParsed.error.issues[0]?.message ??
            `Invalid scenario slug '${request.slug}'.`,
        };
      }

      const stackTrimmed = request.stack.trim();
      if (!isStackProfile(stackTrimmed)) {
        return {
          ok: false,
          kind: "invalid-stack",
          message: `Invalid stack '${request.stack}'. Allowed stacks: ${VALID_STACK_PROFILES.join(", ")}.`,
        };
      }

      const rawVersion =
        request.version !== undefined
          ? request.version.trim()
          : DEFAULT_SCENARIO_VERSION;
      const versionParsed = versionSchema.safeParse(rawVersion);
      if (!versionParsed.success) {
        return {
          ok: false,
          kind: "invalid-version",
          message:
            versionParsed.error.issues[0]?.message ??
            `Invalid version '${rawVersion}'.`,
        };
      }

      const rawRegistry = request.registry ?? defaultRegistry;
      const registryResult = normalizeAndValidateRegistry(rawRegistry);
      if (!registryResult.ok) {
        return {
          ok: false,
          kind: "invalid-registry",
          message: registryResult.message,
        };
      }

      const slug = slugParsed.data;
      const stack = stackTrimmed;
      const version = versionParsed.data;
      const imageRef = `${registryResult.value}/${slug}:${stack}-${version}`;

      return {
        ok: true,
        scenario: {
          slug,
          stack,
          version,
          imageRef,
        },
      };
    },
  };
}

