// @ts-check
/**
 * What the processes that ended during a hold owe to the living, and what passes to their living ancestors.
 *
 * A COMMAND THAT STARTS ONE CHILD AFTER ANOTHER (a loop, `xargs`, `make`) moves little itself (HEY-381): what an ended process added up to, with what its own ended children had, goes to its nearest living ancestor, which {@link Hold.choose}
 * reads. It is kept apart from the ancestor's own total, so a run's figure has it once.
 *
 * THE FIRST LOOK TAKES THE BASELINE and adds nothing: what a process had read before the hold is not the hold's. A process born later counts all it has done.
 *
 * AN ENDED CHILD IS OWED UNTIL IT IS REAPED (HEY-479): the kernel adds its bytes to its parent's figure when its process entry goes, not when it leaves `cgroup.procs`, so what the hold had read of it is taken off the parent only
 * once that entry has gone. What the figure has not grown by then is owed for one look more, as the child may have been reaped after the figure was read. That entry is the bound: a parent that never reaps is charged its own growth in
 * full, and one that ignores SIGCHLD, whose child goes at once and never adds its bytes, loses at most the two looks that settle it.
 */
import { present } from "../../../../lib/present.ts";
import type { RunProcess } from "../../host-readings/run-processes.types.ts";
import { keyOf } from "../command-keys.ts";
import type { AmountOf, Ended, Family, Owed, Passed, Tally } from "../hold.types.ts";

/** The key of the living parent of `top` in `family`, or undefined. PURE. */
const heirOf = (top: Ended, family: Family): string | undefined => family.living.get(top.process.ppid);

/** All that is owed to the living among `processes` once the `ended` of this look are gone from them: what was `owed` before, and what they owe. */
export function owedAt(owed: readonly Owed[], ended: readonly Ended[], processes: readonly RunProcess[]): Owed[] {
  return [...rehomed(owed, ended, processes), ...newlyOwed(ended, processes)];
}

/** What the `ended` of this look owe to the living among `processes`. */
function newlyOwed(ended: readonly Ended[], processes: readonly RunProcess[]): Owed[] {
  const passed = passedUp(ended, processes, (tally) => (tally.last ?? 0) + tally.owed);
  return passed.filter(({ amount }) => amount > 0).map(({ child, heir, amount }) => ({ child, heir, amount }));
}

/**
 * What passes to the living from the `ended` processes: those that ended below one another are one child, the topmost, of its nearest ancestor among `processes`, and pass to none when it has none there. PURE.
 *
 * @param ended the processes that ended, as they were last seen, each with its tally
 * @param processes the processes that live
 * @param amountOf what of an ended process's tally passes
 */
function passedUp(ended: readonly Ended[], processes: readonly RunProcess[], amountOf: AmountOf): Passed[] {
  const family = familyOf(ended, processes);
  const passed = new Map<Ended, Passed>();
  const add = (each: Ended): void => {
    const top = topmostEnded(each, family.ended);
    const heir = heirOf(top, family);
    if (heir !== undefined) passed.set(top, { child: top.process, heir, amount: (passed.get(top)?.amount ?? 0) + amountOf(each.tally) });
  };
  for (const each of ended) add(each);
  return passed.values().toArray();
}

/** The highest of `gone` and its ancestors that is among `ended`. PURE. */
function topmostEnded(gone: Ended, ended: ReadonlyMap<number, Ended>): Ended {
  let top = gone;
  for (let parent = ended.get(top.process.ppid); parent !== undefined; parent = ended.get(top.process.ppid)) top = parent;
  return top;
}

/** The `ended` processes and the living `processes`, each by pid. PURE. */
function familyOf(ended: readonly Ended[], processes: readonly RunProcess[]): Family {
  return { ended: new Map(ended.map((each) => [each.process.pid, each])), living: new Map(processes.map((process) => [process.pid, keyOf(process)])) };
}

/**
 * What was `owedBefore`, each to a parent that still lives among `processes`. A parent that is among the `ended` may have reaped its child before it ended: the amount is then in its own figure, so it is owed to its living ancestor and
 * waits for the parent to be reaped.
 */
function rehomed(owedBefore: readonly Owed[], ended: readonly Ended[], processes: readonly RunProcess[]): Owed[] {
  const family = familyOf(ended, processes);
  const gone = new Map(ended.map((each) => [keyOf(each.process), each]));
  return owedBefore.flatMap((owed) => {
    const parent = gone.get(owed.heir);
    if (parent === undefined) return owed;
    const top = topmostEnded(parent, family.ended);
    const heir = heirOf(top, family);
    return heir === undefined ? [] : { child: top.process, heir, amount: owed.amount };
  });
}

/** Keep, on the living ancestor among `processes` of each of the `ended`, in the hold's `tallies`, what they added up to in the hold: the sum over its ended children, and the largest one. */
export function keepEnded(tallies: ReadonlyMap<string, Tally>, ended: readonly Ended[], processes: readonly RunProcess[]): void {
  const passed = passedUp(ended, processes, (tally) => tally.total + tally.endedSum);
  for (const each of passed) keepChild(tallies, each);
}

function keepChild(tallies: ReadonlyMap<string, Tally>, { heir, amount }: Passed): void {
  const tally = present(tallies.get(heir), "the tally of the living ancestor");
  tally.endedSum += amount;
  tally.endedMax = Math.max(tally.endedMax, amount);
}
