/**
 * Once a minute, beside the board's other figures (HEY-506): an error line for each run ended idle since the last look, with or without a metrics store, and the
 * suite-slot figures sent to `tickets.monitoring.metrics`.
 */
import { readFile } from "node:fs/promises";
import { cpus, hostname, totalmem } from "node:os";
import { join } from "node:path";

import { IDLE_ENDS_LOG } from "../../suite-slots/suite-slot-record/slot-folder.ts";
import { sendSamples } from "../failure-alerts/remote-write.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { idleEndLine, slotSamples, suitesHeld } from "./figures.ts";
import type { Seen, SlotStore } from "./publish.types.ts";
import { readSlots } from "./reads.ts";

/** How far before a board's first look an idle end is still logged: one written while the board was away for less than this is not lost. */
export const LOOK_BACK_MS = 300_000;

const seen = new WeakMap<PoolContext, Seen>();

/** Log the new idle ends and send the figures of the slots that `context` names, if it names a slot folder. Never rejects. */
export async function publishSuiteSlotFigures(context: PoolContext): Promise<void> {
  const directory = context.deps.suiteSlotDirectory;
  if (directory === undefined) return;
  const own = seenBy(context);
  await logIdleEnds(directory, own);
  const metrics = context.settings.monitoring?.metrics ?? null;
  if (metrics !== null) await trySend({ context, directory, metrics, own });
}

/** What the board of `context` has seen, from its first look on. */
function seenBy(context: PoolContext): Seen {
  const own = seen.get(context) ?? { from: context.now() - LOOK_BACK_MS, logged: new Set<string>(), isUnsent: false };
  seen.set(context, own);
  return own;
}

async function logIdleEnds(directory: string, own: Seen): Promise<void> {
  const text = await idleEndsText(directory);
  const fresh = text.split("\n").filter((line) => line !== "" && !own.logged.has(line) && Date.parse(line.split("\t", 1)[0]) >= own.from);
  for (const line of fresh) logIdleEnd(line, own);
}

/** The text of `idle-ends.log` in `directory`: none where no run has been ended idle. */
async function idleEndsText(directory: string): Promise<string> {
  try {
    return await readFile(join(directory, IDLE_ENDS_LOG), "utf8");
  } catch {
    return "";
  }
}

function logIdleEnd(line: string, own: Seen): void {
  own.logged.add(line);
  log(idleEndLine(line.split("\t")));
}

/** Send the figures to the `metrics` of `store`, saying a failure once until one gets through. */
async function trySend(store: SlotStore): Promise<void> {
  const { metrics, own } = store;
  try {
    await send(store);
  } catch (error) {
    if (!own.isUnsent) log(`monitoring: the suite-slot figures could not be sent to ${metrics}: ${messageOf(error)}`);
    Object.assign(own, { isUnsent: true });
  }
}

async function send({ context, directory, metrics, own }: SlotStore): Promise<void> {
  const reading = await readSlots(directory, suitesHeld({ cores: cpus().length, totalBytes: totalmem() }));
  const at = context.now();
  const samples = slotSamples(hostname(), reading, { at, last: own.last });
  Object.assign(own, { last: { at, holders: reading.holders } });
  await sendSamples(metrics, samples, at);
  Object.assign(own, { isUnsent: false });
}
