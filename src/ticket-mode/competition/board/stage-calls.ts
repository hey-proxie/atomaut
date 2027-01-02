/** The board's calls of a stage's process: each one that fails is said on the board's log, and the next pass reads what is there. */
import { join } from "node:path";

import { attemptAsync, messageOf } from "../../../lib/attempt.ts";
import { log } from "../../pool/pool-state.ts";
import { find } from "../../queue/queue-entries-and-outcomes.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import type { Watched } from "./board.types.ts";
import { REQUEST_FILE } from "./folder-files.ts";

/** Starts the stage of the marked run `watched`, for at most `minutes`. One that does not start is found lost at the next pass. One whose run was taken off the board meanwhile is stopped again. */
export async function startStage(watched: Watched, minutes: number): Promise<void> {
  const { context, entry, seams, competing } = watched;
  const { key } = entry.ticket;
  const launch = { key, ticketDir: ticketDirectory(context.settings, key), request: join(competing.folder, REQUEST_FILE), minutes };
  const started = await attemptAsync(() => seams.stage.start(launch));
  if (!started.ok) log(`${key}: its competition did not start (${messageOf(started.error)})`);
  if (find(context.store.get(), key)?.competing === undefined) await stopStage(watched);
}

/** Ends the stage of the run `watched` with everything it started. */
export async function stopStage(watched: Watched): Promise<void> {
  const { context, entry, seams } = watched;
  const { key } = entry.ticket;
  const stopped = await attemptAsync(() => seams.stage.stop(key, ticketDirectory(context.settings, key)));
  if (!stopped.ok) log(`${key}: its competition was not stopped (${messageOf(stopped.error)})`);
}

/** Whether the process of the stage of `watched` runs. One systemd cannot say of counts as gone, so that the run never waits for good. */
export async function isStageLive(watched: Watched): Promise<boolean> {
  const { entry, seams } = watched;
  const asked = await attemptAsync(() => seams.stage.isLive(entry.ticket.key));
  if (!asked.ok) log(`${entry.ticket.key}: its competition's process could not be asked about (${messageOf(asked.error)})`);
  return asked.ok && asked.value;
}
