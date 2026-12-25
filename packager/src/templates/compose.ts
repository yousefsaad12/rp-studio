import { stringify as stringifyYaml } from "yaml";
import type { AssessmentManifest } from "@rp-studio/shared";
import type { ProfileTemplateStrategy } from "./types.js";

export function formatComposeDuration(ms: number): string {
  return ms % 1000 === 0 ? `${ms / 1000}s` : `${ms}ms`;
}

export interface BuildDockerComposeInput {
  manifest: AssessmentManifest;
  imageRef: string;
  strategy: Pick<ProfileTemplateStrategy, "anonymousVolumes" | "pollingEnv">;
}

export function buildDockerCompose({
  manifest,
  imageRef,
  strategy,
}: BuildDockerComposeInput): string {
  const composeDoc = {
    services: {
      app: {
        image: imageRef,
        build: ".",
        init: true,
        ports: ["3001:3001", "5173:5173"],
        volumes: [".:/app", ...strategy.anonymousVolumes],
        environment: {
          HOST: "0.0.0.0",
          PORT: "3001",
          ...strategy.pollingEnv,
        },
        healthcheck: {
          test: ["CMD", "curl", "-fsS", manifest.healthcheck.url],
          interval: formatComposeDuration(manifest.healthcheck.intervalMs),
          timeout: formatComposeDuration(manifest.healthcheck.timeoutMs),
          retries: 5,
          start_period: "10s",
        },
      },
    },
  };

  const rendered = stringifyYaml(composeDoc, { lineWidth: 0 }).replaceAll(
    "\r\n",
    "\n",
  );
  return rendered.endsWith("\n") ? rendered : `${rendered}\n`;
}
