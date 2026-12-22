#!/usr/bin/env node
import { createProgram } from "./cli.js";

const program = createProgram();

try {
  await program.parseAsync(process.argv);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Error: ${message}`);
  process.exitCode = 1;
}
