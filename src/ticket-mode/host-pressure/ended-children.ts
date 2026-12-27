// @ts-check
/**
 * What a hold is told of ended children (HEY-479), for the pressure watch and the read notice: a child that has ended and is not reaped is gone from `cgroup.procs` while its process entry, and so its bytes, still stand. "Standing" is the
 * same pid with the same start time, so a reused pid counts as gone. Only the children a hold awaits are asked about.
 */
import { keyOf } from "./command-keys.ts";
import type { Hold } from "./hold.ts";
import type { EndedBefore, ProcessIdentity } from "./hold.types.ts";
import type { LookReads, LookFacts, StartOf } from "./ended-children.types.ts";
import type { RunProcess } from "./run-processes.types.ts";

/**
 * Read the processes, ask what `hold` needs to know of the ended ones, and record the look. It answers the processes read.
 *
 * THE FIRST LOOK LISTS the children that had ended already and reads the processes again for its baseline: a child reaped before it was listed is then in the figures.
 *
 * @param hold the hold that records
 * @param reads what is read through
 * @param facts how many starts wait, and the frozen runs as they are after the processes were read
 */
export async function recordLook(hold: Hold, reads: LookReads, facts: LookFacts): Promise<readonly RunProcess[]> {
  const endedBefore = hold.needsEndedBefore ? await endedAmong(await reads.processes(), reads) : [];
  const processes = await reads.processes();
  const standing = await standingOf(hold.awaited(processes), reads.startOf);
  hold.record(processes, { starts: facts.starts, frozen: new Set(facts.frozen()), standing, endedBefore });
  return processes;
}

/** The children of `processes` that have ended and are not reaped, as `endedChildren` lists them, each with its parent. */
async function endedAmong(processes: readonly RunProcess[], { endedChildren }: LookReads): Promise<EndedBefore[]> {
  const found = await Promise.all(processes.map(async (parent) => {
    const children = await endedChildren(parent.pid);
    return children.map((child) => ({ child, parent }));
  }));
  return found.flat();
}

/** The keys of those of `children` whose pid still has their start time, as `startOf` reads it. */
async function standingOf(children: readonly ProcessIdentity[], startOf: StartOf): Promise<Set<string>> {
  const found = await Promise.all(children.map(async (child) => ((await startOf(child.pid)) === child.started ? keyOf(child) : null)));
  return new Set(found.filter((key) => key !== null));
}
