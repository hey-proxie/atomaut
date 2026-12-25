// @ts-check
/**
 * Telling a worker its background command stands still (HEY-367), as the pool does it: it decides and types in one call. A run is told only when it waits on that background shell, and once for that command, which the
 * run's log remembers across a restart of the board.
 */
import { readFile } from "node:fs/promises";
import { rootPaneOf } from "../../agents/herdr-agents.ts";
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { transcriptOf } from "../claude-account/allowance.ts";
import { liveBackgroundWork } from "../background-work/background-work.ts";
import { entryOfUnit } from "../host-pressure/pool-fit.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { tellFromBoard } from "../pane-screen/pool-pane-input.ts";
import { log } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { hasLogEvent } from "../queue/run-log.ts";
import { taskMarker } from "./commands.ts";
import type { StalledNotice, Told } from "./watch.ts";

/** Whether the run of `entry` is one that waits on its own background work: running, idle on a working note, and with no declared event the board watches for it. */
const waitsOnItsShell = (entry: Entry): boolean => entry.phase === "running" && entry.working?.waiting === true && (entry.working.waits?.length ?? 0) === 0;

/** Tell the worker of the run scoped under `unit` on the board of `ctx` that the command of the background task `task` stands still, by typing `text`, if the run waits on that shell. */
export async function tellStalledCommand(ctx: PoolContext, unit: string, { task, text }: StalledNotice): Promise<Told> {
  const entry = entryOfUnit(ctx, unit);
  if (entry === undefined || !waitsOnItsShell(entry)) return "later";
  if (wasTold(ctx, entry, task)) return "never";
  const shells = await liveShells(ctx, entry);
  if (shells === null) return "refused";
  return shells.includes(task) ? typeNotice(ctx, entry.ticket.key, text) : "never";
}

/** Whether the log of the run `entry` on the board of `ctx` already holds the notice of `task`. */
const wasTold = (ctx: PoolContext, entry: Entry, task: string): boolean =>
  hasLogEvent(ctx.store.get(), entry.ticket.key, (event) => event.kind === "pane-input" && event.by === "board" && event.sent.includes(taskMarker(task)));

/** Type `text` into the pane of the run of `key` on the board of `ctx`. */
async function typeNotice(ctx: PoolContext, key: string, text: string): Promise<Told> {
  const told = await attemptAsync(() => tellFromBoard(ctx, key, text));
  if (told.ok) return "told";
  log(`stalled commands: ${key}'s worker was not told its command stands still (${messageOf(told.error).split("\n")[0]})`);
  return "refused";
}

/** The background shells the transcript of the run `entry` shows as live, found through `ctx`, or null when it cannot be read. */
async function liveShells(ctx: PoolContext, entry: Entry): Promise<readonly string[] | null> {
  const read = await attemptAsync(async () => {
    const path = transcriptOf(ctx, entry);
    if (path === null) return null;
    const pane = entry.pane ?? rootPaneOf(entry.workspace!);
    const startedAt = (await ctx.paneClaudeStart?.(pane)) ?? undefined;
    return liveBackgroundWork(await readFile(path, "utf8"), startedAt).shells;
  });
  return read.ok ? read.value : null;
}
