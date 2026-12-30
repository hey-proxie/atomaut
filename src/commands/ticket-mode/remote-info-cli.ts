#!/usr/bin/env node
// @ts-check
import { refuseUnknownFlags } from "../../lib/cli-flags.ts";
import { remoteInfo } from "../../ticket-mode/remote-access/remote-info-command.ts";
import { readTicketSettings } from "../../ticket-mode/settings/host-file-reading.ts";

refuseUnknownFlags([], { entry: import.meta.url, command: "atomaut ticket:remote-info" });
try {
  const info = remoteInfo(readTicketSettings(), { toTerminal: process.stdout.isTTY === true });
  process.stdout.write(`${JSON.stringify(info)}\n`);
} catch (error) {
  process.stderr.write(`ticket:remote-info: ${String((error as Error)?.message ?? error)}\n`);
  process.exit(1);
}
