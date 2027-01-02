import { readFileSync } from "node:fs";
import { Command } from "commander";
import { registerDiffCommand } from "./commands/diff.js";
import { registerDownCommand } from "./commands/down.js";
import { registerInfoCommand } from "./commands/info.js";
import { registerPullCommand } from "./commands/pull.js";
import { registerReportCommand } from "./commands/report.js";
import { registerReproCommand } from "./commands/repro.js";
import { registerResetCommand } from "./commands/reset.js";
import { registerTestCommand } from "./commands/test.js";
import { registerUpCommand } from "./commands/up.js";

function getCliVersion(): string {
  const pkgUrl = new URL("../package.json", import.meta.url);
  const parsed: unknown = JSON.parse(readFileSync(pkgUrl, "utf8"));
  if (
    typeof parsed === "object" &&
    parsed !== null &&
    "version" in parsed &&
    typeof parsed.version === "string"
  ) {
    return parsed.version;
  }
  return "0.0.0";
}

export function createProgram(): Command {
  const cmd = new Command()
    .name("rps")
    .description(
      "RP Studio CLI — pull, run, and grade real-world engineering scenarios",
    )
    .version(getCliVersion())
    .showSuggestionAfterError(true)
    .showHelpAfterError("(run with --help for usage)");

  registerInfoCommand(cmd);
  registerPullCommand(cmd);
  registerDiffCommand(cmd);
  registerResetCommand(cmd);
  registerUpCommand(cmd);
  registerDownCommand(cmd);
  registerReproCommand(cmd);
  registerTestCommand(cmd);
  registerReportCommand(cmd);
  return cmd;
}
