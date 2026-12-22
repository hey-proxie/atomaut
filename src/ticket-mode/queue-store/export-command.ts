#!/usr/bin/env node
/**
 * `atomaut ticket:queue-export`: write the board's whole queue back into `queue.json`, the one file a release from before the database reads (HEY-274, ADR 0024).
 *
 * IT IS THE STEP BEFORE GOING BACK to such a release, with the instance stopped: one that runs writes its short `queue.json` over this one at its next save, so the command refuses while the service runs. The database stays, and a newer
 * release that starts on the exported file moves it in again and sets the old database aside. Exit 0 when the file is written, 1 when it is not.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { attempt, messageOf } from "../../lib/attempt.ts";
import { refuseUnknownFlags } from "../../lib/cli-flags.ts";
import { queueFileOf } from "../../install/instance-queue.ts";
import { defaultServiceDeps, serviceState } from "../../install/service.ts";
import { saveQueue } from "../queue.ts";
import type { TicketSettings } from "../settings.ts";
import { hostSettingsOf } from "../worktree-command.ts";
import { readQueueAt } from "./read.ts";

/** What the command reads: the board's settings, and whether its instance runs as a service. */
export type ExportDeps = Readonly<{ settings: () => Pick<TicketSettings, "stateDir" | "max">; isRunning: () => boolean }>;

/** The command's exit code, and the line it prints: on stderr when the code is not 0. */
export type ExportResult = Readonly<{ code: 0 | 1; out: string }>;

/** Write the queue of the board `deps` names whole into its `queue.json`. */
export function exportQueue(deps: ExportDeps): ExportResult {
  const written = attempt((): ExportResult => {
    if (deps.isRunning()) return { code: 1, out: "ticket:queue-export: the instance is running, and would write over the file: run `atomaut stop instance` first" };
    const board = deps.settings();
    const path = queueFileOf(board);
    const queue = readQueueAt(path, board.max);
    saveQueue(path, queue);
    return { code: 0, out: `${path} holds the whole queue again, ${queue.entries.length} runs: an older release can start on it` };
  });
  return written.ok ? written.value : { code: 1, out: `ticket:queue-export: ${messageOf(written.error)}` };
}

/** Prints the line of `result`, and returns its exit code. */
function printed(result: ExportResult): number {
  (result.code === 0 ? process.stdout : process.stderr).write(`${result.out}\n`);
  return result.code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  refuseUnknownFlags([], { entry: import.meta.url, command: "atomaut ticket:queue-export" });
  process.exitCode = printed(exportQueue({ settings: () => hostSettingsOf(process.env), isRunning: () => serviceState("instance", defaultServiceDeps()) === "running" }));
}
