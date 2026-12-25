#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:remote-info -- print this instance's port, key and terminal address as JSON, for another machine's `ticket:ui` that runs it over ssh
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { boardKeyPath, readBoardKey } from "./remote-access/board-key.ts";
import type { RemoteInfo } from "./remote-access/remote-info-parsing.types.ts";
import type { TicketSettings } from "./settings/index.types.ts";
import { readTicketSettings } from "./settings/settings.ts";

/**
 * What this machine's board answers as, for another board to reach it. REFUSES when stdout is a terminal, and when the board has no key yet.
 * The key goes only to a pipe: another machine's board reads it over ssh, so a person at a terminal would have it on their screen.
 * @param settings the board's settings: its port, its state folder and its terminal address
 * @param options what the caller asks for
 * @param options.toTerminal whether stdout is a terminal
 * @param readKey reads the board key from the given file path
 */
export function remoteInfo(settings: TicketSettings, { toTerminal }: { toTerminal: boolean; }, readKey: (path: string) => string = readBoardKey): RemoteInfo {
  if (toTerminal) throw new Error("this prints the board's key for another machine's board to read over ssh, so it refuses to print it to a terminal");
  return { port: settings.port, key: readKey(boardKeyPath(settings.stateDir)), terminal: settings.terminal };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  refuseUnknownFlags([], { entry: import.meta.url, command: "atomaut ticket:remote-info" });
  try {
    process.stdout.write(`${JSON.stringify(remoteInfo(readTicketSettings(), { toTerminal: process.stdout.isTTY === true }))}\n`);
  } catch (err) {
    process.stderr.write(`ticket:remote-info: ${String((err as Error)?.message ?? err)}\n`);
    process.exit(1);
  }
}
