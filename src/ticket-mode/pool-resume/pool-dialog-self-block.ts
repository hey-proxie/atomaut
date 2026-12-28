// @ts-check
/**
 * A dialog the board cannot classify that says Claude Code will block the request by itself is left to do so (HEY-471): a restart would lose the agent's context over something that ends in minutes.
 * It is held until {@link SELF_BLOCK_GRACE_MS} after the time it named when the board first saw it. The deadline is fixed then, so a countdown that freezes cannot hold the run for ever. Nothing is stored on the queue:
 * after a board restart the deadline is set afresh from the countdown then on the pane.
 */
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, runPlace } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { UnrecognisedPrompt } from "./pool-dialog-restart.types.ts";
import type { Held } from "./pool-dialog-self-block.types.ts";

/** How long past the time the dialog named it may still show before it is treated as any other. */
export const SELF_BLOCK_GRACE_MS = 60_000;

const heldBy = new WeakMap<PoolContext, Map<string, Held>>();

/**
 * Whether the dialog `prompt` on the pane of `entry`'s run is left to Claude Code to block on this look of the pool `context`: then the run is neither restarted nor marked as waiting for a person. A talk session
 * never is, since a person is at its terminal.
 */
export function isLeftToBlock(context: PoolContext, entry: Entry, prompt: UnrecognisedPrompt): boolean {
  if (entry.talk === true) return false;
  const deadline = deadlineOf(context, entry, prompt);
  return deadline !== undefined && context.now() < deadline;
}

/** The pane of `entry`'s run no longer shows the dialog the pool `context` held: the next one gets a deadline of its own. */
export function forgetDeadline(context: PoolContext, entry: Entry): void {
  heldBy.get(context)?.delete(runPlace(context, entry).name);
}

/** The time the dialog `prompt` of `entry`'s run is held until, kept from the first sight of this dialog in this workspace, or undefined when it never said it blocks itself. `context` is the pool's. */
function deadlineOf(context: PoolContext, entry: Entry, prompt: UnrecognisedPrompt): number | undefined {
  const held = heldIn(context);
  const { name } = runPlace(context, entry);
  const known = held.get(name);
  if (known?.pane === (entry.workspace ?? "") && known.dialog === prompt.dialog) return known.until;
  held.delete(name);
  if (prompt.blocksInMs === undefined) return undefined;
  const until = context.now() + prompt.blocksInMs + SELF_BLOCK_GRACE_MS;
  held.set(name, { pane: entry.workspace ?? "", dialog: prompt.dialog, until });
  log(`${entry.ticket.key}: its dialog says Claude Code will block the request by itself, so it is left to do so until ${new Date(until).toISOString()}`);
  return until;
}

/** The dialogs the pool `context` holds, by run name, made on first use. */
function heldIn(context: PoolContext): Map<string, Held> {
  const held = heldBy.get(context) ?? new Map<string, Held>();
  heldBy.set(context, held);
  return held;
}
