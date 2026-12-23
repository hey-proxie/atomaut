/**
 * The pass that keeps the code host's holds as the queue wants them (HEY-305). It calls the host only where the queue and the record differ, so a steady board makes no calls; a refused call is said and made again on the next pass.
 *
 * @module
 */
import { log, messageOf } from "../pool-state.ts";
import type { PoolContext } from "../pool-context.ts";
import { holdChanges, type HoldChanges, type Holds } from "./decide.ts";
import { readHolds, writeHolds } from "./store.ts";

/** One of the two things the code host is asked of a hold: whether it is to be `on`, and `what` a refusal says could not be done. */
type Ask = Readonly<{ on: boolean; what: string }>;

const HOLD: Ask = { on: true, what: "held from the merge queue" };
const RELEASE: Ask = { on: false, what: "released" };

/** Place and lift what the queue of `ctx` asks, or null when there is nothing to do, so a quiet pass takes no turn of the event loop. */
export function sweepMergeHolds(ctx: PoolContext): Promise<void> | null {
  if (ctx.codeHost.holdFromQueue === undefined) return null;
  const held = recordedHolds(ctx.settings.stateDir);
  if (held === null) return null;
  const changes = holdChanges(ctx.store.get(), held);
  const count = changes.place.length + changes.lift.length + changes.forget.length;
  return count === 0 ? null : apply(ctx, changes, held).catch((err: unknown) => log(`the record of held pull requests could not be written: ${messageOf(err)}`));
}

/** Whether a round holds the pull request at `url`, by the record in `stateDir`, or null when the record cannot be read, so no other reason may lift the label. */
export function isHeldForRound(stateDir: string, url: string): boolean | null {
  const held = recordedHolds(stateDir);
  return held === null ? null : held[url] !== undefined;
}

/** The record in `stateDir`, or null, said on the log, when it cannot be read: then no hold is placed or lifted. */
function recordedHolds(stateDir: string): Holds | null {
  try {
    return readHolds(stateDir);
  } catch (err) {
    log(`the record of held pull requests could not be read, so no hold was placed or lifted: ${messageOf(err)}`);
    return null;
  }
}

/** Make the changes (`place`, `lift`, `forget`) to what is `held` through `ctx`, writing the record after each one, a refused hold included. */
async function apply(ctx: PoolContext, { place, lift, forget }: HoldChanges, held: Holds): Promise<void> {
  let holds = forget.reduce(without, held);
  if (forget.length > 0) writeHolds(ctx.settings.stateDir, holds);
  for (const each of place) holds = await placed(ctx, holds, each);
  for (const url of lift) holds = await lifted(ctx, holds, url);
}

/** `holds` with the hold on `url` for the ticket `key` placed and recorded, or `holds` when the host of `ctx` did not take it. */
async function placed(ctx: PoolContext, holds: Holds, { url, key }: { url: string; key: string }): Promise<Holds> {
  const hold = { key, since: ctx.now() };
  if (!(await isDone(ctx, url, HOLD))) return recorded(ctx, { ...holds, [url]: { ...hold, refused: true } });
  log(`${key}: ${url} is held from the merge queue while its round is due`);
  return recorded(ctx, { ...holds, [url]: hold });
}

/** `holds` with the hold on `url` lifted and recorded, or `holds` when the host of `ctx` did not take it. */
async function lifted(ctx: PoolContext, holds: Holds, url: string): Promise<Holds> {
  if (!(await isDone(ctx, url, RELEASE))) return holds;
  log(`${holds[url].key}: the hold on ${url} is lifted`);
  return recorded(ctx, without(holds, url));
}

/** Write `holds` to the record of `ctx`, and answer them. */
function recorded(ctx: PoolContext, holds: Holds): Holds {
  writeHolds(ctx.settings.stateDir, holds);
  return holds;
}

/** `holds` without the one on `url`. */
function without(holds: Holds, url: string): Holds {
  return Object.fromEntries(Object.entries(holds).filter(([each]) => each !== url));
}

/** Make the `ask` of the code host of `ctx` for the pull request at `url`, and answer whether it is now so: a refusal is said on the log. */
async function isDone(ctx: PoolContext, url: string, ask: Ask): Promise<boolean> {
  const refusal = await refusalOfAsk(ctx, url, ask);
  if (refusal !== null) log(`${url} could not be ${ask.what}: ${refusal}`);
  return refusal === null;
}

/** Why the code host of `ctx` did not do the `ask` for the pull request at `url`, which says whether it is to be `on`, or null once it has. */
async function refusalOfAsk(ctx: PoolContext, url: string, { on }: Ask): Promise<string | null> {
  try {
    return (await ctx.codeHost.holdFromQueue!(url, on)) ? null : "it is not so on the read back";
  } catch (err) {
    return messageOf(err);
  }
}
