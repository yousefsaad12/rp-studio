import type { AssessmentManifest, StackProfile } from "@rp-studio/shared";

export interface GeneratedTemplates {
  profile: StackProfile;
  imageRef: string;
  dockerfile: string;
  dockerignore: string;
  dockerCompose: string;
}

export interface ProfileTemplateStrategy {
  dockerignoreExtras: readonly string[];

  anonymousVolumes: readonly string[];

  pollingEnv: Readonly<Record<string, string>>;

  buildDockerfile: (manifest: AssessmentManifest) => string;
}

export type TemplateRegistry = Record<StackProfile, ProfileTemplateStrategy>;
