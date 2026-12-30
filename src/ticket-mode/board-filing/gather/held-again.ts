// @ts-check
/**
 * Holding again what the last pass held, when the pass cannot work it out afresh.
 */
import type { Run } from "../gather.types.ts";
import type { HeldEntry } from "../held/held.types.ts";
import { whyWords } from "../held/held-words.ts";
import type { PassState } from "../pass-state.ts";
import { lastHeldAs } from "./gather-reads.ts";

/**
 * Hold again what the last pass held of `run`, whose file cannot be read now: once its run has left the queue, the held filings are the only record of it.
 * @param state the pass
 * @param run a run on the queue, or one that left it with something held
 * @param prefix what the ids of the file's filings start with
 */
export function holdUnread(state: PassState, run: Run, prefix: string): void {
  const held = state.marked.lastHeld.filter(({ id, runKey }) => runKey === run.key && id.startsWith(prefix) && !state.isDone(id));
  for (const entry of held) holdAgain(state, entry, "no board action: the file of its run cannot be read now, and is read again at each pass");
}

/**
 * Hold `entry` as the last pass held it, with its reason.
 * @param state the pass
 * @param entry what the last pass held
 * @param act what acts on it now
 */
export function holdAgain(state: PassState, entry: HeldEntry, act: string): void {
  const { id, since, ...meta } = entry;
  const isNewlyMoved = meta.why === "moved" && lastHeldAs(state, id)?.why !== "moved";
  const last = isNewlyMoved ? undefined : state.signals.find(({ kind, target }) => kind === "filing-held" && target === id);
  state.holdAside(id, { key: null, since, reason: last?.reason ?? `${whyWords(meta.why, meta.escalation)}: ${meta.title}`, act }, meta);
}
