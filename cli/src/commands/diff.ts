import type { Command } from "commander";
import {
  computeWorkspaceDiff,
  type ComputeWorkspaceDiffResult,
  type FileDiffStatus,
  type WorkspaceDiffData,
} from "../workspace/diff.js";

export interface DiffCommandOptions {
  dir: string;
  stat?: boolean;
}

const STATUS_BADGE: Record<FileDiffStatus, string> = {
  added: "A",
  modified: "M",
  deleted: "D",
};

export async function runDiff(
  options: DiffCommandOptions,
): Promise<ComputeWorkspaceDiffResult> {
  return computeWorkspaceDiff(options.dir, {
    includePatches: !options.stat,
  });
}

export function formatDiffOutput(
  data: WorkspaceDiffData,
  options: { stat?: boolean } = {},
): string {
  if (data.totalChanges === 0) {
    return "No changes from starter snapshot.";
  }

  const lines: string[] = [];
  for (const file of data.files) {
    lines.push(`${STATUS_BADGE[file.status]} ${file.path}`);
  }

  const summaryParts: string[] = [];
  if (data.changes.added.length > 0) {
    summaryParts.push(`${data.changes.added.length} added`);
  }
  if (data.changes.modified.length > 0) {
    summaryParts.push(`${data.changes.modified.length} modified`);
  }
  if (data.changes.deleted.length > 0) {
    summaryParts.push(`${data.changes.deleted.length} deleted`);
  }

  const fileLabel = data.totalChanges === 1 ? "file" : "files";
  lines.push(
    "",
    `${data.totalChanges} ${fileLabel} changed (${summaryParts.join(", ")}).`,
  );

  if (options.stat) {
    return lines.join("\n");
  }

  for (const file of data.files) {
    lines.push("");
    if (file.skippedReason === "binary") {
      lines.push(`--- ${file.path}: binary file changed (diff skipped)`);
    } else if (file.skippedReason === "too-large") {
      lines.push(`--- ${file.path}: file exceeds 1 MB limit (diff skipped)`);
    } else if (file.patch) {
      lines.push(file.patch);
    }
  }

  return lines.join("\n");
}

interface RawDiffFlags {
  stat: boolean;
  json: boolean;
}

export function registerDiffCommand(program: Command): void {
  program
    .command("diff")
    .description(
      "Show files and line-by-line changes since the initial starter snapshot",
    )
    .argument("[dir]", "Path to a pulled scenario directory", ".")
    .option("--stat", "Show only the changed file summary without patches", false)
    .option("--json", "Print structured diff output as JSON", false)
    .action(async (dir: string, flags: RawDiffFlags) => {
      const result = await runDiff({ dir, stat: flags.stat });
      if (!result.ok) {
        console.error(result.message);
        process.exitCode = 1;
        return;
      }

      if (flags.json) {
        console.log(JSON.stringify(result.data, null, 2));
        return;
      }

      console.log(formatDiffOutput(result.data, { stat: flags.stat }));
    });
}
