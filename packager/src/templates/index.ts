import {
  buildImageRef,
  deriveStackProfile,
  type AssessmentManifest,
} from "@rp-studio/shared";
import { buildDockerCompose } from "./compose.js";
import {
  buildDotnetDockerfile,
  buildGoDockerfile,
  buildNodeDockerfile,
} from "./dockerfiles.js";
import { buildDockerignore } from "./dockerignore.js";
import type {
  GeneratedTemplates,
  ProfileTemplateStrategy,
  TemplateRegistry,
} from "./types.js";

const NODE_STRATEGY: ProfileTemplateStrategy = {
  dockerignoreExtras: [],
  anonymousVolumes: ["/app/node_modules"],
  pollingEnv: {
    CHOKIDAR_USEPOLLING: "true",
    WATCHPACK_POLLING: "true",
  },
  buildDockerfile: buildNodeDockerfile,
};

export const TEMPLATE_REGISTRY: TemplateRegistry = {
  express: NODE_STRATEGY,
  "node-http": NODE_STRATEGY,
  nestjs: NODE_STRATEGY,
  dotnet: {
    dockerignoreExtras: ["**/bin", "**/obj"],
    anonymousVolumes: [
      "/app/server/obj",
      "/app/server/bin",
      "/app/node_modules",
    ],
    pollingEnv: {
      DOTNET_USE_POLLING_FILE_WATCHER: "true",
      CHOKIDAR_USEPOLLING: "true",
    },
    buildDockerfile: buildDotnetDockerfile,
  },
  go: {
    dockerignoreExtras: ["tmp", "*.exe"],
    anonymousVolumes: ["/go/pkg/mod", "/app/node_modules"],
    pollingEnv: {
      CHOKIDAR_USEPOLLING: "true",
    },
    buildDockerfile: buildGoDockerfile,
  },
};

export function generateTemplates(
  manifest: AssessmentManifest,
  registry: string,
): GeneratedTemplates {
  const profile = deriveStackProfile(manifest.stack);
  const imageRef = buildImageRef(manifest, registry);
  const strategy = TEMPLATE_REGISTRY[profile];

  return {
    profile,
    imageRef,
    dockerfile: strategy.buildDockerfile(manifest),
    dockerignore: buildDockerignore(strategy.dockerignoreExtras),
    dockerCompose: buildDockerCompose({ manifest, imageRef, strategy }),
  };
}

export type {
  GeneratedTemplates,
  ProfileTemplateStrategy,
  TemplateRegistry,
} from "./types.js";
