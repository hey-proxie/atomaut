/**
 * Split out of `src/blocking-impact.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: B4_DEADLOCK_KIND, BlockingIo, Holding, LOCK_GRIDLOCK_KIND, deadlockEscalationText, deadlockRowComment, openBlockersOf, writeAtomic. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { deadlockKey, pathText, type Sighting } from "./b4-cycle.ts";
import { recordFailure } from "./failure-ledger.ts";

/** The failure-ledger class key (`FAILURE_KINDS` is the closed list of the first move; this is the third fix's own key, read by `class-repeat` as any ledger key is). */
export const LOCK_GRIDLOCK_KIND = "lock-gridlock";

/** The ledger class key of a cycle the gate escalated (agent-org#5009): a pull request waiting on a row B4 shelves because of that pull request. Not seeded in `FAILURE_KINDS`, for `LOCK_GRIDLOCK_KIND`'s reason. */
export const B4_DEADLOCK_KIND = "b4-deadlock";

/**
 * One holder's shelving at one tick: the shelved rows, and the held rows that shelve them. `heldIn` is the keyed tracker the held rows are in (absent for the home tracker's), which is where a row
 * write goes; `null` when one holder's held rows are in two trackers, whose bare numbers a row write cannot tell apart, so none is made.
 */
export type Holding = { rows: number[]; heldRows: number[]; heldIn?: string | null };

/** The OPEN rows a row's `blockedBy` edge names. `nodes` keeps closed blockers, which are waits that have cleared; a node with no `state` is read as open (`arm-pr.ts`'s `openBlockersOf`, which drags in the arming path and is not imported here). */
export function openBlockersOf(row: any): number[] {
  const nodes: any[] = Array.isArray(row?.blockedBy?.nodes) ? row.blockedBy.nodes : [];
  return nodes.filter((node) => String(node?.state ?? "OPEN").toUpperCase() === "OPEN").map((node) => Number(node?.number));
}

export type BlockingIo = {
  read?: (path: string) => string; write?: (path: string, text: string) => void;
  /** `repo` is the keyed tracker the row is in; absent for the home tracker's. */
  comment?: (row: number, body: string, repo?: string) => void; record?: typeof recordFailure; log?: (line: string) => void;
};

export function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
}

/** The row write on each of the two rows an escalated cycle names. The marker keeps a second tick from reading it as new. */
export function deadlockRowComment(deadlock: Sighting, { woke, minutes, since }: { woke: string | null; minutes: number; since: number }): string {
  return `<!-- b4-deadlock: ${deadlockKey(deadlock)} since ${new Date(since).toISOString()} -->\n**${deadlockEscalationText(deadlock, { woke, minutes })}**`;
}

/** What the escalation is woken with, and what the two rows are told: both rows named, the cycle, and whom it was put to before. */
export function deadlockEscalationText({ pr, shelved, path }: Sighting, { woke, minutes }: { woke: string | null; minutes: number }): string {
  const before = woke === null
    ? `No session is known to hold ${pr}, so nobody was woken before this.`
    : `${woke} was woken once with the instruction to narrow ${pr} or take #${shelved}'s change in, and the cycle was still standing on the next tick.`;
  return `circular wait: ${pr} closes ${pathText(path)}, and B4 shelves #${shelved} behind ${pr}: neither can move, and it has stood for ${minutes} minutes (first read to now). ${before} `
    + `Decide the direction: narrow ${pr} off the overlapping file, take #${shelved}'s change into ${pr}, or release one of the two claims.`;
}
