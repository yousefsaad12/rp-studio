import type { AssessmentManifest } from "@rp-studio/shared";

const NODE_RUNTIME_LINES: readonly string[] = [
  "COPY --from=node:22-bookworm-slim /usr/local/bin/node /usr/local/bin/node",
  "COPY --from=node:22-bookworm-slim /usr/local/lib/node_modules /usr/local/lib/node_modules",
  "RUN ln -sf /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \\",
  "  && ln -sf /usr/local/lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx",
];

const NPM_INSTALL_LINES: readonly string[] = [
  "COPY package*.json ./",
  "RUN (if [ -f package-lock.json ]; then npm ci; else npm install; fi) && rm -rf /root/.npm",
];

export function buildNodeDockerfile(manifest: AssessmentManifest): string {
  const isPrisma = manifest.stack.orm === "prisma";
  const installLines: readonly string[] = isPrisma
    ? [
        'ENV DATABASE_URL="file:./data/dev.db"',
        "COPY package*.json prisma.config* ./",
        "COPY prisma ./prisma",
        "RUN (if [ -f package-lock.json ]; then npm ci; else npm install; fi) \\",
        "  && if [ -f prisma/schema.prisma ]; then npx prisma generate; fi \\",
        "  && rm -rf /root/.npm",
      ]
    : NPM_INSTALL_LINES;

  const lines: string[] = [
    "FROM node:22-bookworm-slim",
    "",
    "WORKDIR /app",
    "",
    "RUN apt-get update \\",
    "  && apt-get install -y --no-install-recommends curl ca-certificates openssl \\",
    "  && rm -rf /var/lib/apt/lists/*",
    "",
    ...installLines,
    "",
    "COPY . .",
  ];

  lines.push(
    "",
    "ENV HOST=0.0.0.0",
    "ENV PORT=3001",
    "",
    "EXPOSE 3001 5173",
    "",
    `CMD ["sh", "-c", ${JSON.stringify(manifest.commands.dev)}]`,
  );

  return `${lines.join("\n")}\n`;
}

export function buildDotnetDockerfile(manifest: AssessmentManifest): string {
  const lines: string[] = [
    "FROM mcr.microsoft.com/dotnet/sdk:8.0",
    "",
    "WORKDIR /app",
    "",
    "RUN apt-get update \\",
    "  && apt-get install -y --no-install-recommends curl ca-certificates \\",
    "  && rm -rf /var/lib/apt/lists/*",
    "",
    ...NODE_RUNTIME_LINES,
    "",
    ...NPM_INSTALL_LINES,
    "",
    "COPY server/Server.csproj ./server/",
    "RUN dotnet restore server/Server.csproj",
    "",
    "COPY . .",
    "",
    "ENV HOST=0.0.0.0",
    "ENV PORT=3001",
    "ENV ASPNETCORE_URLS=http://0.0.0.0:3001",
    "",
    "EXPOSE 3001 5173",
    "",
    `CMD ["sh", "-c", ${JSON.stringify(manifest.commands.dev)}]`,
  ];

  return `${lines.join("\n")}\n`;
}

export function buildGoDockerfile(manifest: AssessmentManifest): string {
  const lines: string[] = [
    "FROM golang:1.23-bookworm",
    "",
    "WORKDIR /app",
    "",
    "RUN apt-get update \\",
    "  && apt-get install -y --no-install-recommends curl ca-certificates \\",
    "  && rm -rf /var/lib/apt/lists/*",
    "",
    ...NODE_RUNTIME_LINES,
    "",
    ...NPM_INSTALL_LINES,
    "",
    "COPY go.mod go.sum* ./",
    "RUN go mod download",
    "",
    "COPY . .",
    "",
    "ENV HOST=0.0.0.0",
    "ENV PORT=3001",
    "",
    "EXPOSE 3001 5173",
    "",
    `CMD ["sh", "-c", ${JSON.stringify(manifest.commands.dev)}]`,
  ];

  return `${lines.join("\n")}\n`;
}
