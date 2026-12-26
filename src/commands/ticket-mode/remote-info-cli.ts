#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:remote-info -- print this instance's port, key and terminal address as JSON, for another machine's `ticket:ui` that runs it over ssh
import { refuseUnknownFlags } from "../../lib/cli-flags.ts";
import { remoteInfo } from "../../ticket-mode/remote-info-command.ts";
import { readTicketSettings } from "../../ticket-mode/settings/settings.ts";

refuseUnknownFlags([], { entry: import.meta.url, command: "atomaut ticket:remote-info" });
try {
  const info = remoteInfo(readTicketSettings(), { toTerminal: process.stdout.isTTY === true });
  process.stdout.write(`${JSON.stringify(info)}\n`);
} catch (error) {
  process.stderr.write(`ticket:remote-info: ${String((error as Error)?.message ?? error)}\n`);
  process.exit(1);
}
