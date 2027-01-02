import path from "node:path";
import type { Command } from "commander";
import {
  resetWorkspace,
  type ResetWorkspaceFailureKind,
} from "../workspace/reset.js";
import { scanWorkspaceChanges } from "../workspace/snapshot.js";
import { walkWorkspace } from "../workspace/walk.js";

export interface ResetCommandOptions {
  dir: string;
  yes?: boolean;
}

export type ResetCommandResult =
  | { ok: true; status: "already-clean"; dir: string }
  | {
      ok: true;
      status: "reset-applied";
      dir: string;
      restored: string[];
      deleted: string[];
      removedRuntimeFiles: string[];
    }
  | {
      ok: false;
      kind: "confirmation-required";
      dir: string;
      toRestore: string[];
      toDelete: string[];
      runtimeFilesToRemove: string[];
      message: string;
    }
  | {
      ok: false;
      kind: ResetWorkspaceFailureKind;
      message: string;
    };

function buildConfirmationMessage(
  toRestore: readonly string[],
  toDelete: readonly string[],
  runtimeFilesToRemove: readonly string[],
): string {
  const lines = ["Reset would apply the following changes:"];

  for (const relPath of toRestore) {
    lines.push(`  restore: ${relPath}`);
  }
  for (const relPath of toDelete) {
    lines.push(`  delete:  ${relPath}`);
  }
  for (const relPath of runtimeFilesToRemove) {
    lines.push(`  wipe db: ${relPath}`);
  }

  lines.push("", "Re-run with --yes (-y) to confirm and apply this reset.");
  return lines.join("\n");
}

export async function runReset(
  options: ResetCommandOptions,
): Promise<ResetCommandResult> {
  const resolvedDir = path.resolve(options.dir);
  const scanned = await scanWorkspaceChanges(resolvedDir);
  if (!scanned.ok) {
    return {
      ok: false,
      kind: scanned.kind === "scan-error" ? "reset-error" : scanned.kind,
      message: scanned.message,
    };
  }

  const { changes } = scanned;
  const { runtimeDbFiles, symlinks } = await walkWorkspace(resolvedDir);
  const toRestore = [...changes.modified, ...changes.deleted].sort();
  const toDelete = [...changes.added, ...symlinks].sort();

  if (
    toRestore.length === 0 &&
    toDelete.length === 0 &&
    runtimeDbFiles.length === 0
  ) {
    return { ok: true, status: "already-clean", dir: resolvedDir };
  }

  if (!options.yes) {
    return {
      ok: false,
      kind: "confirmation-required",
      dir: resolvedDir,
      toRestore,
      toDelete,
      runtimeFilesToRemove: runtimeDbFiles,
      message: buildConfirmationMessage(toRestore, toDelete, runtimeDbFiles),
    };
  }

  const applied = await resetWorkspace(resolvedDir);
  if (!applied.ok) {
    return applied;
  }

  return {
    ok: true,
    status: "reset-applied",
    dir: resolvedDir,
    restored: applied.restored,
    deleted: applied.deleted,
    removedRuntimeFiles: applied.removedRuntimeFiles,
  };
}

export function formatResetSuccess(
  result: Extract<ResetCommandResult, { ok: true }>,
): string {
  if (result.status === "already-clean") {
    return "Workspace is already clean — nothing to reset.";
  }

  const lines = [
    "Workspace reset to clean starter snapshot.",
    `  Restored:    ${result.restored.length}`,
    `  Deleted:     ${result.deleted.length}`,
    `  Wiped DBs:   ${result.removedRuntimeFiles.length}`,
  ];
  return lines.join("\n");
}

interface RawResetFlags {
  yes: boolean;
}

export function registerResetCommand(program: Command): void {
  program
    .command("reset")
    .description(
      "Restore a pulled scenario workspace back to its clean starter snapshot",
    )
    .argument("[dir]", "Path to a pulled scenario directory", ".")
    .option(
      "-y, --yes",
      "Confirm overwriting local edits and deleting added files",
      false,
    )
    .action(async (dir: string, flags: RawResetFlags) => {
      const result = await runReset({ dir, yes: flags.yes });
      if (!result.ok) {
        console.error(result.message);
        process.exitCode = 1;
        return;
      }

      console.log(formatResetSuccess(result));
    });
}
