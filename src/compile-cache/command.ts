#!/usr/bin/env node
// @ts-check
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { runCommand } from "./command-program.ts";

refuseUnknownFlags(["--timer", "--allow-clearing", "--hold-clearing"], { entry: import.meta.url, command: "atomaut prune-compile-cache" });
process.stdout.write(`${runCommand(process.argv.slice(2)).join("\n")}\n`);
