#!/usr/bin/env node
// @ts-check
import { writeBoardSnapshot } from "../../board/board-snapshot.ts";
import { refuseUnknownFlags } from "../../lib/cli-flags.ts";

refuseUnknownFlags([], { entry: import.meta.url, command: "node packages/agent-org/src/commands/board/board-snapshot-cli.ts" });
try {
  const path = writeBoardSnapshot();
  process.stdout.write(`wrote ${path}\n`);
} catch (error) {
  process.stderr.write(`${(error as Error).message}\n`);
  process.exitCode = 1;
}
