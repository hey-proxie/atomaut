import { TRUNK_WORKFLOW } from "../trunk/trunk-red.ts";
import { reads } from "./code-host-reads.ts";
import type { Run } from "./code-host-reads.types.ts";
import { type JumpResult, redStreakReading, redStreak, streakNames, RED_STREAK_MAX_PAGES, RED_STREAK_PAGE_SIZE } from "./trunk-fix-policy.ts";

/**
 * IMPURE. Put ONE granted PR at the front of the merge queue, and say what a READ of the queue then shows.
 *
 * THE VERDICT IS `mergeQueueEntry.position`, NEVER THE MUTATION'S EXIT CODE -- this file's own header records
 * that exit codes lie about success AND failure, and a jump is the write where a false success is the most
 * expensive: a fix believed to be at the front while it waits behind N others. So a mutation that THREW is read
 * back too (it may have landed), and one that succeeded is not believed until the seat says so.
 *
 * NOTHING HERE REMOVES A PR FROM THE QUEUE. One already queued behind others -- somebody's ordinary arm won the
 * race, and `sweep` runs beside `arm` on the same event -- is reported as `behind`, not repositioned: whether a
 * queued PR can be moved is exactly the kind of fact only a live queue can answer.
 *
 * NOT ENQUEUED UNTIL `mergeStateStatus` IS `CLEAN` (every required check green and the approval in place): the
 * row's "once its checks are green". Anything else is `not-jumped`, and the ordinary arm that follows enqueues it
 * at the back the moment it is ready.
 *
 * The head read here is sent with the jump, so a push that lands after the read is refused by GitHub rather than jumped past the whole queue unchecked.
 * @param target the pull request
 * @param target.number its number
 * @param target.repo the repository it lives in
 * @param target.run the caller's `gh` runner, or absent when the code host runs it
 */
export function enqueueAtFront({ number, repo, run }: { number: string; repo: string; run?: Run; }): JumpResult {
  const read = readSeatReading({ number, repo, run });
  return read.kind === "failed" ? read.result : jumpFromSeat({ number, repo, run }, read.seat);
}

function readSeatReading({ number, repo, run }: { number: string; repo: string; run?: Run; }): { kind: "seat"; seat: ReturnType<typeof readSeat>; } | { kind: "failed"; result: JumpResult; } {
  try {
    return { kind: "seat", seat: readSeat({ number, repo, run }) };
  } catch (cause) {
    return { kind: "failed", result: { kind: "not-jumped", why: `could not read #${number}'s queue seat: ${(cause as Error).message}` } };
  }
}

function jumpFromSeat({ number, repo, run }: { number: string; repo: string; run?: Run; }, seat: ReturnType<typeof readSeat>): JumpResult {
  if (seat.mergeQueueEntry !== null && seat.mergeQueueEntry !== undefined) return judgeSeat(seat.mergeQueueEntry, "it was already queued");
  if (seat.mergeStateStatus !== "CLEAN") {
    return { kind: "not-jumped", why: `mergeStateStatus is ${seat.mergeStateStatus}, not CLEAN -- not ready to enqueue yet` };
  }
  return readBack({ number, repo, run }, jumpRefusal(seat, run));
}

function jumpRefusal(seat: ReturnType<typeof readSeat>, run?: Run): string | null {
  try {
    reads.jumpToFront({ id: seat.id, headOid: seat.headRefOid, run });
    return null;
  } catch (cause) {
    return (cause as Error).message;
  }
}

/**
 * @param entry the queue entry the read returned
 * @param entry.position the entry's place in the merge queue, 1 at the front
 * @param entry.state the entry's state
 * @param how how it came to be queued
 */
function judgeSeat(entry: { position: number; state?: string; }, how: string): JumpResult {
  return atFrontOfQueue(entry)
    ? { kind: "front", why: `${how}, and the queue reads back position 1 (${entry.state})` }
    : { kind: "behind", why: `${how}, and the queue reads back position ${entry.position} (${entry.state}), NOT the front` };
}

/**
 * PURE. Is a queue entry the FRONT seat? The ONLY definition of "the jump worked" -- `position === 1`, read back.
 * `null` (not queued) and an entry with no readable position are both NOT at the front: a missing answer is not
 * a yes, which is `armMerge`'s rule about exit codes said the other way round.
 * @param entry the queue entry read back, or null or absent when the PR is not queued
 */
export function atFrontOfQueue(entry: { position?: unknown; } | null | undefined): boolean {
  return entry?.position === 1;
}

/**
 * @param target the pull request to read
 * @param target.number the pull request's number
 * @param target.repo the repository it lives in
 * @param target.run the caller's `gh` runner, or absent when the code host runs it
 */
function readSeat({ number, repo, run }: { number: string; repo: string; run?: Run; }): {
    id: string; headRefOid: string; mergeStateStatus: string;
    mergeQueueEntry: { position: number; state: string; } | null;
} {
  return reads.readQueueSeat({ number, repo, run });
}

/**
 * The seat AFTER the mutation -- the read the verdict is taken from. `refusal` is the mutation's own error, or
 * `null` when it reported success; it changes the SENTENCE only, and the position decides everything else.
 * @param target the pull request
 * @param target.number its number
 * @param target.repo the repository it lives in
 * @param target.run the caller's `gh` runner, or absent when the code host runs it
 * @param refusal the mutation's own error, or null when it reported success
 */
function readBack({ number, repo, run }: { number: string; repo: string; run?: Run; }, refusal: string | null): JumpResult {
  try {
    return judgeReadBack(readSeat({ number, repo, run }).mergeQueueEntry, refusal);
  } catch (cause) {
    return { kind: "unconfirmed", why: `the jump ${refusal === null ? "reported success" : "was refused"} and the read-back FAILED, so its position is unknown: ${(cause as Error).message}` };
  }
}

function judgeReadBack(mergeQueueEntry: { position: number; state: string; } | null, refusal: string | null): JumpResult {
  if (mergeQueueEntry) return judgeSeat(mergeQueueEntry, refusal === null ? "the jump reported success" : `the jump reported a failure (${refusal}) yet it is queued`);
  return refusal === null
    ? { kind: "unconfirmed", why: "the jump reported success and the PR is NOT in the merge queue on read-back" }
    : { kind: "not-jumped", why: `the jump was refused: ${refusal}` };
}

/**
 * Reads `trunk.yml`'s runs on `main` a page at a time, stopping at the first of: the streak ended in a green, the
 * marker's sha was found in it, or the history ran out. Only a marked PR pays for a read, and usually for one page.
 * `null` when the read failed, or when the streak outran `RED_STREAK_MAX_PAGES` without naming the marker's sha --
 * never `[]`, which would say "green" about a trunk nobody looked at, and never a short streak, which would say
 * "the marker names nothing" about a streak nobody finished reading.
 * @param args the repository, the shas the marker names, and the seams the read is made through
 * @param args.repo the repository the workflow runs in
 * @param args.shas the shas the marker names
 * @param args.run the caller's `gh` runner, or absent when the code host runs it
 * @param args.error the seam a read failure is said through
 */
export function readRedStreak({ repo, shas, run, error }: { repo: string; shas: string[]; run?: Run; error: (line: string) => void; }): ReturnType<typeof redStreak> | null {
  const runs: any[] = [];
  const pages = readPagesOrNull({ repo, shas, run, runs, error });
  if (pages === null) return null;
  if (pages !== undefined) return pages;
  error(`arm-pr: ${TRUNK_WORKFLOW}'s red streak on main is longer than ${RED_STREAK_MAX_PAGES * RED_STREAK_PAGE_SIZE} runs and names none of ${shas.join(", ")} -- not read to its end`);
  return null;
}

function readPagesOrNull({ repo, shas, run, runs, error }: { repo: string; shas: string[]; run?: Run; runs: any[]; error: (line: string) => void; }): ReturnType<typeof readRedStreakPages> | null {
  try {
    return readRedStreakPages({ repo, shas, run, runs });
  } catch (cause) {
    error(`arm-pr: could not read ${TRUNK_WORKFLOW}'s runs on main: ${(cause as Error).message}`);
    return null;
  }
}

function readRedStreakPages({ repo, shas, run, runs }: { repo: string; shas: string[]; run?: Run; runs: any[]; }): ReturnType<typeof redStreak> | undefined {
  for (let page = 1; page <= RED_STREAK_MAX_PAGES; page += 1) {
    const settled = readStreakPage({ repo, shas, run, runs, page });
    if (settled !== null) return settled.streak;
  }
  return undefined;
}

function readStreakPage({ repo, shas, run, runs, page }: { repo: string; shas: string[]; run?: Run; runs: any[]; page: number; }): { streak: ReturnType<typeof redStreak>; } | null {
  const answered = reads.trunkRunsPage({ repo, workflow: TRUNK_WORKFLOW, page, perPage: RED_STREAK_PAGE_SIZE, run });
  runs.push(...answered);
  const { streak, ended } = redStreakReading({ workflow_runs: runs });
  return ended || streakNames(streak, shas) || answered.length < RED_STREAK_PAGE_SIZE ? { streak } : null;
}
