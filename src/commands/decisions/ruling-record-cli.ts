#!/usr/bin/env node
// @ts-check
import { main } from "../../decisions/ruling-record.ts";
import { refuseUnknownFlags } from "../../lib/cli-flags.ts";

refuseUnknownFlags(["--session=", "--session", "--on=", "--on", "--check=", "--check", "--grace=", "--grace", "--at=", "--at"],
  { entry: import.meta.url, command: "node src/commands/decisions/ruling-record-cli.ts" });
process.exitCode = main();
