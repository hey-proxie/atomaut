// @ts-check
/**
 * What a pool holds of the line for GitHub's jobs (HEY-690), so that the gate of a pass reads no file: the line as last kept, and the settings as the host file says them now, so that a change is in force without a restart.
 */
import { readFile } from "node:fs/promises";

import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { hostFilePath } from "../jobserver/ticket-state-directory.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { ticketsBlock } from "../settings/value-readers.ts";
import { lineLimitsOf, lineSettingsOf } from "./limits.ts";
import type { Held, LineSettings } from "./line.types.ts";
import { readGithubLine } from "./state.ts";

const pools = new WeakMap<PoolContext, Held>();

/** What was said of a host file that could not be read, by pool. */
const said = new WeakMap<PoolContext, string>();

/** Read the settings again for `context`, and on the first call the line a board before this one kept, so a restart forgets no hold. Answers the settings now in force. */
export async function refreshLine(context: PoolContext): Promise<LineSettings> {
  const held = heldLine(context);
  held.line ??= await readGithubLine(context.settings.stateDir);
  held.settings = await liveSettings(context, held.settings);
  return held.settings;
}

/** What the pool `context` holds of the line, empty before {@link refreshLine}. */
export function heldLine(context: PoolContext): Held {
  const held = pools.get(context) ?? {};
  pools.set(context, held);
  return held;
}

/** The settings the host file of `context` says now, or `last`, the last good ones, when it cannot say; the board's own where there is no such file. */
async function liveSettings(context: PoolContext, last: LineSettings | undefined): Promise<LineSettings> {
  const path = context.hostFile ?? hostFilePath();
  const read = await attemptAsync(() => settingsIn(path));
  if (read.ok) {
    said.delete(context);
    return read.value;
  }
  sayUnread(context, path, read.error);
  return last ?? lineSettingsOf(context.settings);
}

/** The settings the host file at `path` says. THROWS for a file that cannot be read and for a bad value. */
async function settingsIn(path: string): Promise<LineSettings> {
  const host: unknown = JSON.parse(await readFile(path, "utf8"));
  const tickets = ticketsBlock(host);
  return lineSettingsOf(lineLimitsOf(tickets));
}

/** Say once for `context` that the host file at `path` was not read because of `error`. A file that is not there is no fault to say. */
function sayUnread(context: PoolContext, path: string, error: unknown): void {
  const line = `the host file ${path} was not read for the line for GitHub, so the last settings stand: ${messageOf(error)}`;
  const isAbsent = (error as NodeJS.ErrnoException).code === "ENOENT";
  if (isAbsent || said.get(context) === line) return;
  said.set(context, line);
  log(line);
}
