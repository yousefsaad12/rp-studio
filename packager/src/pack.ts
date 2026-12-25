import type { StackProfile } from "@rp-studio/shared";
import {
  defaultDockerRunner,
  type DockerFailure,
  type DockerRunner,
} from "./docker.js";
import { loadManifest, type LoadManifestFailure } from "./manifest.js";
import {
  stampTemplates,
  type StampedFilename,
  type StampTemplatesFailure,
} from "./stamper.js";
import { generateTemplates } from "./templates/index.js";

export interface PackOptions {
  dir: string;
  registry: string;
  dryRun: boolean;
  force: boolean;
  build: boolean;
  push: boolean;
}

export interface RunPackDeps {
  dockerRunner?: DockerRunner;
}

export interface RunPackSuccess {
  ok: true;
  dir: string;
  profile: StackProfile;
  imageRef: string;
  dryRun: boolean;
  built: boolean;
  pushed: boolean;
  writtenFiles: readonly StampedFilename[];
  existingFiles: readonly StampedFilename[];
}

export interface RunPackManifestFailure {
  ok: false;
  stage: "manifest";
  failure: LoadManifestFailure;
}

export interface RunPackStampFailure {
  ok: false;
  stage: "stamp";
  failure: StampTemplatesFailure;
}

export interface RunPackDockerFailure {
  ok: false;
  stage: "docker";
  failure: DockerFailure;
}

export type RunPackFailure =
  | RunPackManifestFailure
  | RunPackStampFailure
  | RunPackDockerFailure;

export type RunPackResult = RunPackSuccess | RunPackFailure;

export async function runPack(
  options: PackOptions,
  deps: RunPackDeps = {},
): Promise<RunPackResult> {
  const manifestResult = await loadManifest(options.dir);
  if (!manifestResult.ok) {
    return {
      ok: false,
      stage: "manifest",
      failure: manifestResult,
    };
  }

  const templates = generateTemplates(
    manifestResult.manifest,
    options.registry,
  );

  const stampResult = await stampTemplates(manifestResult.dir, templates, {
    dryRun: options.dryRun,
    force: options.force,
  });
  if (!stampResult.ok) {
    return {
      ok: false,
      stage: "stamp",
      failure: stampResult,
    };
  }

  if (options.dryRun || (!options.build && !options.push)) {
    return {
      ok: true,
      dir: stampResult.dir,
      profile: templates.profile,
      imageRef: templates.imageRef,
      dryRun: stampResult.dryRun,
      built: false,
      pushed: false,
      writtenFiles: stampResult.writtenFiles,
      existingFiles: stampResult.existingFiles,
    };
  }

  const docker = deps.dockerRunner ?? defaultDockerRunner;

  const preflight = await docker.checkDaemon();
  if (!preflight.ok) {
    return {
      ok: false,
      stage: "docker",
      failure: preflight,
    };
  }

  let built = false;
  if (options.build) {
    const buildResult = await docker.buildImage(
      stampResult.dir,
      templates.imageRef,
    );
    if (!buildResult.ok) {
      return {
        ok: false,
        stage: "docker",
        failure: buildResult,
      };
    }
    built = true;
  }

  let pushed = false;
  if (options.push) {
    const pushResult = await docker.pushImage(templates.imageRef);
    if (!pushResult.ok) {
      return {
        ok: false,
        stage: "docker",
        failure: pushResult,
      };
    }
    pushed = true;
  }

  return {
    ok: true,
    dir: stampResult.dir,
    profile: templates.profile,
    imageRef: templates.imageRef,
    dryRun: false,
    built,
    pushed,
    writtenFiles: stampResult.writtenFiles,
    existingFiles: stampResult.existingFiles,
  };
}
