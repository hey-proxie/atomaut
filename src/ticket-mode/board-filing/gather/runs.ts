// @ts-check
/**
 * The runs whose files a filing pass reads: those on the queue, and those that left it, as long as the last pass held something of them. A run that left the queue is also read when a person released a finding of it that a decision dropped (HEY-324).
 */
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { readFindings, writtenAt } from "../agent-filing/found.ts";
import { readWriterRequests } from "../agent-filing/writer-requests.ts";
import { declinedIn } from "../descent/declined.ts";
import type { NameOf, ReleasedDrop, Run, RunFiles } from "../gather.types.ts";
import type { PassState } from "../pass-state.ts";
import { lastHeldAs } from "./gather-reads.ts";

const RUNS_READ_AT_ONCE = 8;

/**
 * What the files of `runs` hold, read off the board's thread, at most {@link RUNS_READ_AT_ONCE} runs at once, and answered in the order of `runs`: the findings are filed in that order.
 * @param runs the runs whose files are read
 */
export async function filesOf(runs: readonly Run[]): Promise<RunFiles[]> {
  const read: RunFiles[] = [];
  for (let from = 0; from < runs.length; from += RUNS_READ_AT_ONCE) {
    read.push(...(await Promise.all(runs.slice(from, from + RUNS_READ_AT_ONCE).map(async (run) => ({ run, found: await readFindings(run.dir, run.key), requested: await readWriterRequests(run.dir, run.key) })))));
  }
  return read;
}

/**
 * The runs whose files are read: those on the queue, then those that left it with something still held and unsettled.
 * @param state the pass
 */
export function runsOf(state: PassState): Run[] {
  const { entries } = state.ctx.store.get();
  const queued = new Set(entries.map(({ ticket }) => ticket.key));
  const waiting = [...state.marked.lastHeld, ...releasedDrops(state)];
  const left = waiting.flatMap(({ id, runKey }) => (runKey === null || queued.has(runKey) || state.isDone(id) ? [] : [runKey]));
  const runOf = (key: string, entry?: Entry): Run => ({ key, entry, dir: ticketDirectory(state.ctx.settings, key) });
  return [...entries.map((entry) => runOf(entry.ticket.key, entry)), ...[...new Set(left)].map((key) => runOf(key))];
}

/** The findings a decision dropped that a person has released since, as `state` has them (HEY-324): their runs' files are read again, whether or not the run is on the queue. */
const releasedDrops = (state: PassState): readonly ReleasedDrop[] =>
  declinedIn(state.ledger.dropped ?? {}).filter(([id]) => state.marked.released.has(id)).map(([id, { runKey }]) => ({ id, runKey }));

/**
 * Whether the filing `id` of `run` is still to be settled: of a run that left the queue, only what the last pass held or a person released from the dropped is.
 * @param state the pass
 * @param run a run on the queue, or one that left it with something held
 * @param id the filing's id
 */
export const isOpen = (state: PassState, run: Run, id: string): boolean => !state.isDone(id) && (run.entry !== undefined || lastHeldAs(state, id) !== undefined || releasedDrops(state).some((each) => each.id === id));

/**
 * Since when the filing `id` has waited: as the last pass held it, else since its run wrote the file, else now.
 * @param state the pass
 * @param id the filing's id
 * @param path the run's file
 */
export const sinceOf = async (state: PassState, id: string, path: string): Promise<number> => lastHeldAs(state, id)?.since ?? Math.min((await writtenAt(path)) ?? state.at, state.at);

/**
 * `items`, each once by `nameOf`: a worker that wrote one twice asked for one. PURE.
 * @param items what a run's file lists
 * @param nameOf what tells two apart
 */
export const onceEach = <Item>(items: readonly Item[], nameOf: NameOf<Item>): Item[] => new Map(items.map((item) => [nameOf(item), item])).values().toArray();
