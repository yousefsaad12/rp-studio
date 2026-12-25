import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import type { AssessmentManifest, StackProfile } from "@rp-studio/shared";
import { formatComposeDuration } from "./compose.js";
import { buildDockerignore } from "./dockerignore.js";
import { generateTemplates } from "./index.js";

function makeManifest(
  stack: AssessmentManifest["stack"],
  overrides: Partial<AssessmentManifest> = {},
): AssessmentManifest {
  return {
    slug: "orders-sqlite-race",
    title: "Orders SQLite Race",
    version: "1.2.0",
    difficulty: "mid",
    timeboxMinutes: 60,
    xpReward: 150,
    stack,
    healthcheck: {
      url: "http://localhost:3001/api/health",
      intervalMs: 1000,
      timeoutMs: 30000,
    },
    commands: {
      dev: "npm run dev",
      repro: "npm run repro",
      testBaseline: "npm run test:baseline",
    },
    ...overrides,
  };
}

interface ComposeAppService {
  image: string;
  build: string;
  init: boolean;
  ports: string[];
  volumes: string[];
  environment: Record<string, string>;
  healthcheck: {
    test: string[];
    interval: string;
    timeout: string;
    retries: number;
    start_period: string;
  };
}

interface ParsedCompose {
  services: {
    app: ComposeAppService;
  };
}

const PROFILE_CASES: ReadonlyArray<{
  profile: StackProfile;
  stack: AssessmentManifest["stack"];
  expectedBaseImage: string;
  expectedVolumes: string[];
  expectedPollingEnv: Record<string, string>;
  expectedIgnoreExtras: string[];
  expectedDockerfileSnippets: string[];
}> = [
  {
    profile: "express",
    stack: {
      runtime: "node",
      framework: "express",
      orm: "prisma",
      database: "sqlite",
      frontend: "react-vite",
      testRunner: "node:test",
    },
    expectedBaseImage: "FROM node:22-bookworm-slim",
    expectedVolumes: ["/app/node_modules"],
    expectedPollingEnv: {
      CHOKIDAR_USEPOLLING: "true",
      WATCHPACK_POLLING: "true",
    },
    expectedIgnoreExtras: [],
    expectedDockerfileSnippets: ["npx prisma generate"],
  },
  {
    profile: "node-http",
    stack: {
      runtime: "node",
      framework: "node-http",
      orm: "prisma",
      database: "sqlite",
      frontend: "react-vite",
      testRunner: "node:test",
    },
    expectedBaseImage: "FROM node:22-bookworm-slim",
    expectedVolumes: ["/app/node_modules"],
    expectedPollingEnv: {
      CHOKIDAR_USEPOLLING: "true",
      WATCHPACK_POLLING: "true",
    },
    expectedIgnoreExtras: [],
    expectedDockerfileSnippets: ["npx prisma generate"],
  },
  {
    profile: "nestjs",
    stack: {
      runtime: "node",
      framework: "nestjs",
      orm: "prisma",
      database: "sqlite",
      frontend: "react-vite",
      testRunner: "jest",
    },
    expectedBaseImage: "FROM node:22-bookworm-slim",
    expectedVolumes: ["/app/node_modules"],
    expectedPollingEnv: {
      CHOKIDAR_USEPOLLING: "true",
      WATCHPACK_POLLING: "true",
    },
    expectedIgnoreExtras: [],
    expectedDockerfileSnippets: ["npx prisma generate"],
  },
  {
    profile: "dotnet",
    stack: {
      runtime: "dotnet",
      framework: "dotnet",
      orm: "ef-core",
      database: "sqlite",
      frontend: "react-vite",
      testRunner: "dotnet-test",
    },
    expectedBaseImage: "FROM mcr.microsoft.com/dotnet/sdk:8.0",
    expectedVolumes: [
      "/app/server/obj",
      "/app/server/bin",
      "/app/node_modules",
    ],
    expectedPollingEnv: {
      DOTNET_USE_POLLING_FILE_WATCHER: "true",
      CHOKIDAR_USEPOLLING: "true",
    },
    expectedIgnoreExtras: ["**/bin", "**/obj"],
    expectedDockerfileSnippets: [
      "COPY --from=node:22-bookworm-slim /usr/local/bin/node /usr/local/bin/node",
      "RUN dotnet restore server/Server.csproj",
      "ENV ASPNETCORE_URLS=http://0.0.0.0:3001",
    ],
  },
  {
    profile: "go",
    stack: {
      runtime: "go",
      framework: "net-http",
      orm: "sqlc",
      database: "sqlite",
      frontend: "react-vite",
      testRunner: "go-test",
    },
    expectedBaseImage: "FROM golang:1.23-bookworm",
    expectedVolumes: ["/go/pkg/mod", "/app/node_modules"],
    expectedPollingEnv: {
      CHOKIDAR_USEPOLLING: "true",
    },
    expectedIgnoreExtras: ["tmp", "*.exe"],
    expectedDockerfileSnippets: [
      "COPY --from=node:22-bookworm-slim /usr/local/bin/node /usr/local/bin/node",
      "COPY go.mod go.sum* ./",
      "RUN go mod download",
    ],
  },
];

describe("generateTemplates", () => {
  it.each(PROFILE_CASES)(
    "generates deterministic LF templates for profile '$profile'",
    ({
      profile,
      stack,
      expectedBaseImage,
      expectedVolumes,
      expectedPollingEnv,
      expectedIgnoreExtras,
      expectedDockerfileSnippets,
    }) => {
      const manifest = makeManifest(stack);
      const result = generateTemplates(manifest, "ghcr.io/rp-studio/");

      expect(result.profile).toBe(profile);
      expect(result.imageRef).toBe(
        `ghcr.io/rp-studio/orders-sqlite-race:${profile}-1.2.0`,
      );

      // All 3 generated files must use LF line endings and end with a newline
      for (const content of [
        result.dockerfile,
        result.dockerignore,
        result.dockerCompose,
      ]) {
        expect(content).not.toContain("\r\n");
        expect(content.endsWith("\n")).toBe(true);
      }

      // Dockerfile assertions
      expect(result.dockerfile).toContain(expectedBaseImage);
      expect(result.dockerfile).toContain("rm -rf /root/.npm");
      expect(result.dockerfile).toContain("ENV HOST=0.0.0.0");
      expect(result.dockerfile).toContain("EXPOSE 3001 5173");
      expect(result.dockerfile).toContain('CMD ["sh", "-c", "npm run dev"]');
      for (const snippet of expectedDockerfileSnippets) {
        expect(result.dockerfile).toContain(snippet);
      }
      if (stack.orm === "prisma") {
        expect(result.dockerfile).toContain(
          'ENV DATABASE_URL="file:./data/dev.db"',
        );
        expect(result.dockerfile).toContain("COPY prisma ./prisma");
        expect(result.dockerfile.indexOf("COPY prisma ./prisma")).toBeLessThan(
          result.dockerfile.indexOf("npm ci"),
        );
      }

      // .dockerignore assertions
      for (const mandatory of [
        ".git",
        "node_modules",
        "dist",
        "*.db",
        "*.db-journal",
        "*.db-wal",
        ".env",
        ".DS_Store",
        ...expectedIgnoreExtras,
      ]) {
        expect(result.dockerignore).toContain(mandatory);
      }

      // docker-compose.yml assertions (parsed back as valid YAML)
      const parsed = parseYaml(result.dockerCompose) as ParsedCompose;
      const app = parsed.services.app;

      expect(app.image).toBe(result.imageRef);
      expect(app.init).toBe(true);
      expect(app.ports).toEqual(["3001:3001", "5173:5173"]);
      expect(app.volumes).toEqual([".:/app", ...expectedVolumes]);
      expect(app.environment).toMatchObject({
        HOST: "0.0.0.0",
        PORT: "3001",
        ...expectedPollingEnv,
      });
      expect(app.healthcheck).toMatchObject({
        test: ["CMD", "curl", "-fsS", "http://localhost:3001/api/health"],
        interval: "1s",
        timeout: "30s",
      });
    },
  );

  it("safely JSON-escapes quotes in manifest.commands.dev", () => {
    const manifest = makeManifest(
      {
        runtime: "node",
        framework: "express",
        orm: "prisma",
        database: "sqlite",
        frontend: "react-vite",
        testRunner: "node:test",
      },
      {
        commands: {
          dev: 'concurrently "npm run dev:api" "npm run dev:web"',
          repro: "npm run repro",
          testBaseline: "npm run test:baseline",
        },
      },
    );

    const { dockerfile } = generateTemplates(manifest, "ghcr.io/rp-studio");
    expect(dockerfile).toContain(
      'CMD ["sh", "-c", "concurrently \\"npm run dev:api\\" \\"npm run dev:web\\""]',
    );
  });
});

describe("template helpers", () => {
  it("deduplicates and trims dockerignore extras", () => {
    const content = buildDockerignore(["  .git  ", "", "   ", "**/bin", "**/bin"]);
    const lines = content.trimEnd().split("\n");
    expect(lines.filter((line) => line === ".git")).toHaveLength(1);
    expect(lines.filter((line) => line === "**/bin")).toHaveLength(1);
  });

  it("formats Compose durations cleanly in seconds or milliseconds", () => {
    expect(formatComposeDuration(1000)).toBe("1s");
    expect(formatComposeDuration(30000)).toBe("30s");
    expect(formatComposeDuration(500)).toBe("500ms");
    expect(formatComposeDuration(1500)).toBe("1500ms");
  });
});
