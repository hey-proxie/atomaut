// @ts-check
/**
 * Where the board thread's time went, from the CPU profiles the hold watcher takes (HEY-677): the share it was busy, garbage collection's, and the calls with the most time. It reads how often each node was sampled,
 * not every sample. The line is said once ten minutes of profile have been counted, less what is lost between two profiles.
 */
import { levelLine } from "../../lib/text/level-line.ts";
import type { CpuProfile } from "../loop-holds/loop-holds.types.ts";
import { callsOf } from "../loop-holds/naming.ts";
import type { Counted, ProfileTaker, TallyNode, TallyParts, TallyTotals } from "./board-use.types.ts";

/** How much profile makes a line, in µs: nine of the ten minutes between two restarts. */
export const LINE_AFTER_US = 540_000_000;
/** How many calls the line names. */
export const NAMED_CALLS = 5;
const US_PER_MINUTE = 60_000_000;

const nothing = (): TallyTotals => ({ total: 0, idle: 0, collecting: 0, calls: new Map() });

/**
 * Takes each profile of the board thread, and says where the time went.
 * @param parts what the line is said through
 */
export function busyTally(parts: TallyParts): ProfileTaker {
  let totals = nothing();
  return (profile) => {
    count(totals, profile, parts.root);
    if (totals.total < LINE_AFTER_US) return;
    parts.err(`${levelLine(`${parts.name}: ${said(totals)}`, "info")}\n`);
    totals = nothing();
  };
}

/** Add `profile` to `totals`, its frames placed under `root`. Each sample stands for the same share of the profile's length. */
function count(totals: TallyTotals, profile: CpuProfile, root: string): void {
  const nodes: readonly TallyNode[] = profile.nodes;
  const hits = nodes.reduce((sum, { hitCount = 0 }) => sum + hitCount, 0);
  if (hits === 0) return;
  const length = profile.endTime - profile.startTime;
  const calls = callsOf(nodes, nodes.filter(({ hitCount = 0 }) => hitCount > 0).map(({ id }) => id), root);
  Object.assign(totals, { total: totals.total + length });
  for (const { id, hitCount = 0, callFrame } of nodes) addTime(totals, { own: callFrame.functionName, call: calls.get(id), time: (hitCount / hits) * length });
}

/** Add what one node took to `totals`: `own` is its function, `call` what it is counted as, and `time` how long, in µs. */
function addTime(totals: TallyTotals, { own, call, time }: Counted): void {
  if (own === "(idle)") Object.assign(totals, { idle: totals.idle + time });
  else if (own === "(garbage collector)") Object.assign(totals, { collecting: totals.collecting + time });
  else if (call !== undefined && time > 0) totals.calls.set(call, (totals.calls.get(call) ?? 0) + time);
}

function said({ total, idle, collecting, calls }: TallyTotals): string {
  const share = (time: number): string => `${((100 * time) / total).toFixed(1)}%`;
  const most = calls.entries().toArray().toSorted((a, b) => b[1] - a[1]).slice(0, NAMED_CALLS);
  const named = most.map(([call, time]) => `${call} ${share(time)}`).join("; ");
  return `the board thread was busy ${share(total - idle)} of ${Math.round(total / US_PER_MINUTE)} minutes, garbage collection ${share(collecting)}, most in: ${named}`;
}
