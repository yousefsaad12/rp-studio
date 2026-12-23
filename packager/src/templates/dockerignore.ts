export const BASE_DOCKERIGNORE_ENTRIES: readonly string[] = [
  ".git",
  "**/node_modules",
  "**/dist",
  "**/*.db",
  "**/*.db-journal",
  "**/*.db-wal",
  ".env",
  ".env.*",
  "!.env.example",
  ".DS_Store",
];

export function buildDockerignore(extras: readonly string[] = []): string {
  const entries = new Set<string>();

  for (const rawEntry of [...BASE_DOCKERIGNORE_ENTRIES, ...extras]) {
    const entry = rawEntry.trim();
    if (entry.length > 0) {
      entries.add(entry);
    }
  }

  return `${Array.from(entries).join("\n")}\n`;
}
