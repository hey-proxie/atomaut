// @ts-check
/**
 * A run the board marked crashed whose worker is still working is taken back into its workspace (A11-240).
 */

import type { ListedAgent } from "../../../agents/herdr-agents.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, runPlace, updateEach } from "../../pool/pool-state.ts";
import type { KeyedQueueChange } from "../../pool/pool-state.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { adoptCrashed } from "../../queue/queue-readopt.ts";
import type { AdoptedPane } from "../../queue/queue-readopt.types.ts";
import type { CrashedRunReadopt } from "./crashed-readopt.types.ts";
import { seatOf } from "./herdr-seats.ts";
import { takeBack } from "./take-back.ts";

/**
 * A finished run the board marked crashed that holds no workspace: the kind {@link readoptCrashed} looks for.
 * @param entry the queue entry
 */
const isCrashedWithoutPane = (entry: Entry): boolean => entry.phase === "finished" && entry.outcome?.kind === "crashed" && entry.workspace === undefined;

/**
 * Take back each run the board marked crashed whose herdr workspace is listed `working` (A11-240): the worker carried on, so the run is running again in that workspace and pane, with its outcome dropped, and the
 * card says it was marked crashed and found alive. A batch's run is taken back whole, every ticket marked crashed with it. A ticket the board had put back from the working state is moved there and claimed again.
 * `agents` is the listing the pass reads once. Any other status leaves a crashed run crashed. Only `working` counts: an idle or done pane beside a crashed run may be a worker that has finished.
 * @param context the pool's context
 * @param agents the listing the pass reads once
 */
export function readoptCrashed(context: PoolContext, agents: readonly ListedAgent[]): void {
  const { store } = context;
  const working = new Map(agents.filter((agent) => agent.status === "working").map((agent) => [agent.label, agent]));
  if (working.size === 0) return;
  const taken = new Set<string>();
  const crashed = store.get().entries.filter(isCrashedWithoutPane);
  for (const entry of crashed) readoptCrashedRun(context, entry, { working, taken });
}

/** The change that takes each member of a run marked crashed back into `seat`, all at one time, so that the tickets of a batch share their slot. */
const adoptionInto = (seat: AdoptedPane): KeyedQueueChange => (queue, key) => adoptCrashed(queue, key, seat);

function readoptCrashedRun(context: PoolContext, entry: Entry, { working, taken }: CrashedRunReadopt): void {
  const { now, store } = context;
  const { name } = runPlace(context, entry);
  const agent = working.get(name);
  const seat = agent === undefined ? null : seatOf(context, agent);
  if (seat === null || taken.has(name)) return;
  taken.add(name);
  const members = store.get().entries.filter((each) => isCrashedWithoutPane(each) && runPlace(context, each).name === name);
  updateEach(context, members, adoptionInto({ workspace: seat.workspace, pane: seat.pane, now: now() }));
  log(`${members.map(({ ticket }) => ticket.key).join(", ")}: marked crashed, but its worker is working in ${name}, so the run is running again`);
  for (const member of members) if (member.movedFrom === undefined) takeBack(context, store.get().entries.find((each) => each.ticket.key === member.ticket.key) ?? member);
}
