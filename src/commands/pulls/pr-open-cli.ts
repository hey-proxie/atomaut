#!/usr/bin/env node
// @ts-check
import { launchGate } from "../../board-snapshot/on-disk/launch-check.ts";
import { EXIT_NOTHING_SENT } from "../../pr-open/exit-codes.ts";
import { runFromCli } from "../../pulls/pr-open.ts";

if (launchGate(`pr-open ${process.argv[2] ?? ""}`.trim())) {
  process.exitCode = EXIT_NOTHING_SENT;
} else {
  process.exitCode = await runFromCli(process.env);
}
