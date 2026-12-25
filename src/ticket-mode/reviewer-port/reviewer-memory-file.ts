/**
 * The pool's memory of its reviewers, as the file `reviewerMemoryPath` names holds it: what `ReviewerMemory` keeps, how `readReviewerMemory` reads that
 * file back, and how `writeReviewerMemory` writes it.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ReviewBlock, ReviewBrief } from "../../plugins/contracts/reviewer.types.ts";
import { isReviewerStart, type ReviewerStart } from "./reviewer-restarts.ts";

/**
 * Where a pool keeps what it remembers of its reviewers: `tickets/reviewers.json` under the state directory.
 *
 * @param stateDir the state directory the pool keeps its state in
 */
export function reviewerMemoryPath(stateDir: string): string {
  return join(stateDir, "tickets", "reviewers.json");
}

/**
 * What a re-post of a reviewer's verdict has done for one `url@head` (A11-83): how many attempts were made, and the reason the last one was refused.
 * Kept on disk, so a restart does not reset the count. `fresh` is set once the pool has started a FRESH reviewer for the head after the first one ended with no verdict file and its one
 * prompt came to nothing (A11-459): a head gets one, and a second ending with no file is the failure the run says. `retryAt` is set once the pool has given up on the head's verdict that way (A11-485): at that time (epoch ms) it starts
 * the cycle again with a fresh reviewer, so a give-up is moved on by the pool and never parked for a person. On disk, so a restart keeps the retry. `since` is set on the record of a RE-REVIEW's verdict (HEY-145): the time of the
 * look of the re-review it belongs to, which tells it from a first review's record and from an earlier re-review's.
 * `blocked` is set once the head's reviewer said it can give no verdict (HEY-275): the pool then prompts, starts and schedules nothing for the head by itself. An older board ignores it.
 */
export type Repost = { attempts: number; reason?: string; fresh?: true; retryAt?: number; since?: number; blocked?: Blocked; asked?: number };

/** Why a head's reviewer could give no verdict (HEY-275), its words cleaned, when it wrote so (`at`, epoch ms), and when the worker was `asked` to mend the acceptance, once for the head. */
export type Blocked = ReviewBlock & Readonly<{
  asked?: number;
  /** Set for a head held back for its paperwork (HEY-375): each miss, and the digest of the body they were read from. */
  misses?: readonly string[];
  body?: string;
}>;

/**
 * What a reviewer was started against for one `url@head` (A11-235): when it started, and the pull request body it was started with. A description edit is not a new head, so this is what a later look compares
 * the body with, and the time a reply has to follow. The newest start of the head is the one kept. `decisions` is the ticket's decisions the start was briefed with, empty when it was briefed with none (A11-250);
 * a look written before then has none, and its decisions are unknown: the head is never re-reviewed for them. A Decisions change is a new decision, so this is what a later look compares them with. `plan` is the plan's decisions the start was briefed
 * with (A11-290), kept the same way: a planner's amendment of a decision is a new decision too, and a look without it is never re-reviewed for the plan. `decided` is the lines of the ticket's Decisions that changed and so summoned this re-review (A11-290),
 * absent for a start no Decisions change summoned: a re-review that stays not convinced after them is a stand-off the planner is shown at once. `rereview` is what a re-review's brief was told had
 * answered the review (HEY-141), so a re-review a restart took is briefed with it again: the look then holds the description and the Decisions as that start saw them, and no later comparison finds the change.
 * A re-review started again with that same brief keeps the look it stands in for (HEY-145), so what arrived since is still new to a later comparison, and `startedAt` then says when the reviewer that runs now was started.
 * `briefed` is the ticket's decisions the reviewer that runs NOW was started with (HEY-325), which `decisions` is not for a stand-in: absent for a reviewer the board only adopted, or one no run's ticket briefed.
 * `seat` is the label of the seat the reviewer was started in (HEY-341), absent for one only adopted. `asked` is the `needs a decision` the door would not post, kept for the card, and `askedAt` is when the board kept it (HEY-146): a session's answer counts for it only when it is newer than that. A look kept before then has `asked` and no `askedAt`, and its answers are counted from `at`.
 */
export type Look = { at: number; startedAt?: number; body: string; decisions?: string; briefed?: string; plan?: string; decided?: string; asked?: string; askedAt?: number; refusedOver?: string; rereview?: ReviewBrief["rereview"]; seat?: string };

/**
 * What herdr's refusals to start the reviewer for one `url@head` have come to (A11-241): herdr's reason for the last one, and how many in a row gave that same reason. A different reason starts the count again at 1.
 * Kept on disk, so a restart does not reset the count and `atomaut doctor`, a separate process, can read it.
 */
export type StartRefusal = { reason: string; count: number };

/**
 * The reviewer's approval the board recorded for a head with an equal patch (A11-482): the commit it was given at (`from`), the review's address, when the board recorded it, and when it asked the arm bot to arm the pull request
 * (`asked`, absent until an ask was made). A stacked pull request rebased onto main after the one below it merged has a new head and the same patch, and the verdict door refuses a second review there.
 */
export type Carried = { from: string; review: string; at: number; asked?: number };

/**
 * The pull request and the head a `url@head` key of the memory names (A11-241). A pull request's address holds no `@`, so the last one splits them.
 *
 * @param key the `url@head` key
 */
export function splitHeadKey(key: string): { url: string; head: string } {
  const at = key.lastIndexOf("@");
  return { url: key.slice(0, at), head: key.slice(at + 1) };
}

/**
 * What a pool remembers of its reviewers across a restart: the head each seat's reviewer was started for (`heads`, by seat label), the reviewers
 * started (`started`, `url@head`), the verdicts a worker was asked to answer (`resumed`, `url@head`), the re-posts of a verdict not on its pull request
 * (`reposts`, `url@head`), the heads a reply to a block earned one re-review of (`rereviewed`, `url@head`, A11-156), and when each OTHER instance was last seen under the review claim's
 * context on any head (`seen`, by instance name, epoch ms, A11-172), and why a reviewer started WITHOUT a claim has none (`unclaimed`, `url@head` to GitHub's reason, A11-172), which the board keeps saying
 * while it runs, across a restart and for a `ticket:review` start too, and the look each head's newest start had (`looks`, `url@head`, A11-235), and herdr's refusals to start a head's reviewer (`refusals`, `url@head`, A11-241), and the approvals carried to a head with an equal patch (`carried`, `url@head`, A11-482), and the reviewer starts of the last hour, each marked when it was a restart (`starts`, A11-519). The pool holds it and the port reads `heads` and writes `seen`.
 */
export type ReviewerMemory = { heads: Map<string, string>; started: Set<string>; resumed: Set<string>; reposts: Map<string, Repost>; rereviewed: Set<string>; seen: Map<string, number>; unclaimed: Map<string, string>; looks: Map<string, Look>; refusals: Map<string, StartRefusal>; carried: Map<string, Carried>; starts: ReviewerStart[] };

/** Nothing remembered: what a pool starts from when there is no file, and what a file it cannot read is read as. */
export const noReviewerMemory = (): ReviewerMemory => ({ heads: new Map(), started: new Set(), resumed: new Set(), reposts: new Map(), rereviewed: new Set(), seen: new Map(), unclaimed: new Map(), looks: new Map(), refusals: new Map(), carried: new Map(), starts: [] });

/**
 * The memory on disk. A file that is not there is nothing remembered yet; one that is there and is not what `writeReviewerMemory` writes is
 * `unreadable`, and is also nothing remembered. Neither throws.
 *
 * @param path the memory file, as {@link reviewerMemoryPath} names it
 */
export function readReviewerMemory(path: string): MemoryRead {
  const read = readMemoryFile(path);
  return "text" in read ? parseReviewerMemory(read.text) : { memory: noReviewerMemory(), unreadable: read.unreadable };
}

type MemoryRead = { memory: ReviewerMemory; unreadable: boolean };

function readMemoryFile(path: string): { text: string } | { unreadable: boolean } {
  try {
    return { text: readFileSync(path, "utf8") };
  } catch (error) {
    return { unreadable: (error as NodeJS.ErrnoException).code !== "ENOENT" };
  }
}

function parseReviewerMemory(text: string): MemoryRead {
  try {
    return memoryOf(JSON.parse(text));
  } catch {
    return { memory: noReviewerMemory(), unreadable: true };
  }
}

/**
 * The memory a parsed file holds, or a throw when the file is not one. `reposts` is absent in a file written before A11-83: nothing was re-posted then.
 * `rereviewed` is absent in a file written before A11-156: no head was re-reviewed then. `seen` and `unclaimed` are absent in a file written before A11-172,
 * and in one for a pool that saw no other instance and started nothing without a claim. An entry of either that is not the right type is left out, not a
 * reason to forget every started head: neither is what keeps a head from being started twice. `looks` is absent in a file written before A11-235 (and a look
 * has no `decisions` before A11-250), and a look that is not the right shape is left out like a `seen` entry: the head then has none, and is re-reviewed by a
 * reply only. `refusals` is absent in a file written before A11-241, and in one for a pool whose starts herdr never refused. One that is not the right shape
 * is left out like a `look`: its head is then refused again from a count of 1. `carried` is absent in a file written before A11-482, and in one for a pool
 * that carried no approval. One that is not the right shape is left out: its head is then read again, and carried again if its approval still stands.
 *
 * @param data the file, parsed
 */
function memoryOf(data: any): MemoryRead {
  const reposts: Record<string, unknown> = data?.reposts ?? {};
  const rereviewed: unknown = data?.rereviewed ?? [];
  if (malformedMemory(data, reposts, rereviewed)) {
    throw new Error("not a reviewer memory");
  }
  return { memory: { heads: new Map(Object.entries(data.heads) as [string, string][]), started: new Set(data.started), resumed: new Set(data.resumed),
    reposts: new Map(Object.entries(reposts) as [string, Repost][]), rereviewed: new Set(rereviewed as string[]),
    seen: new Map(entriesOf(data.seen, (at): at is number => typeof at === "number" && Number.isFinite(at))), unclaimed: new Map(entriesOf(data.unclaimed, (reason): reason is string => typeof reason === "string")),
    looks: new Map(entriesOf(data.looks, lookOf)), refusals: new Map(entriesOf(data.refusals, refusalOf)), carried: new Map(entriesOf(data.carried, carriedOf)), starts: startsOf(data.starts) }, unreadable: false };
}

function entriesOf<T>(value: unknown, isT: (item: unknown) => item is T): [string, T][] {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? Object.entries(value).filter((entry): entry is [string, T] => isT(entry[1])) : [];
}

function lookOf(value: unknown): value is Look {
  return value !== null && typeof value === "object" && Number.isFinite((value as Look).at) && typeof (value as Look).body === "string"
    && ((value as Look).decisions === undefined || typeof (value as Look).decisions === "string") && ((value as Look).plan === undefined || typeof (value as Look).plan === "string")
    && ((value as Look).decided === undefined || typeof (value as Look).decided === "string") && isReadableRefusal(value as Look)
    && isReadableRereview(value as Look) && ((value as Look).seat === undefined || typeof (value as Look).seat === "string");
}

function refusalOf(value: unknown): value is StartRefusal {
  return value !== null && typeof value === "object" && typeof (value as StartRefusal).reason === "string"
    && Number.isInteger((value as StartRefusal).count) && (value as StartRefusal).count >= 1;
}

function carriedOf(value: unknown): value is Carried {
  return value !== null && typeof value === "object" && typeof (value as Carried).from === "string" && typeof (value as Carried).review === "string"
    && Number.isFinite((value as Carried).at) && ((value as Carried).asked === undefined || Number.isFinite((value as Carried).asked));
}

/** Whether the parsed `data` is no reviewer memory: `heads` is not a map of strings, `started`, `resumed` and `rereviewed` are not lists of strings, or `reposts` is not a map of well-formed re-posts. PURE. */
function malformedMemory(data: any, reposts: Record<string, unknown>, rereviewed: unknown): boolean {
  return data === null || typeof data !== "object" || data.heads === null || typeof data.heads !== "object"
    || !Object.values(data.heads).every((head) => typeof head === "string") || !stringsOf(data.started) || !stringsOf(data.resumed) || !stringsOf(rereviewed)
    || reposts === null || typeof reposts !== "object" || !Object.values(reposts).every(repostOf);
}

/** Whether `value` is a list of strings. PURE. */
function stringsOf(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/** Whether `value` is a well-formed re-post record. PURE. */
function repostOf(value: any): boolean {
  return value !== null && typeof value === "object" && Number.isInteger(value.attempts) && value.attempts >= 0
    && (value.reason === undefined || typeof value.reason === "string") && (value.fresh === undefined || value.fresh === true) && (value.retryAt === undefined || Number.isFinite(value.retryAt))
    && (value.since === undefined || Number.isFinite(value.since)) && (value.blocked === undefined || isBlocked(value.blocked));
}

/** Whether `value` is a well-formed record of a blocked review. PURE. */
function isBlocked(value: any): value is Blocked {
  return value !== null && typeof value === "object" && (value.fault === "acceptance" || value.fault === "environment") && typeof value.command === "string" && typeof value.reason === "string"
    && Number.isFinite(value.at) && (value.asked === undefined || Number.isFinite(value.asked)) && (value.misses === undefined || stringsOf(value.misses));
}

/**
 * The starts a memory file's `value` holds (A11-519): none for a file written before A11-519, or for a pool that started nothing in the last hour, since only a memory with a start writes them. A start that is not the
 * right shape is left out: it is one fewer counted, and no reason to forget the rest. PURE.
 */
function startsOf(value: unknown): ReviewerStart[] {
  return Array.isArray(value) ? value.filter(isReviewerStart) : [];
}

/** Whether what a look keeps of a re-review reads as one: `rereview`, what had answered the review, and `startedAt`, when the reviewer that runs now was started. PURE. */
const isReadableRereview = ({ rereview, startedAt }: Look): boolean =>
  (rereview === undefined || Array.isArray(rereview?.replies)) && (startedAt === undefined || Number.isFinite(startedAt));

/** Whether what a look keeps of a verdict the door would not post reads as one: the question `asked` and when (`askedAt`), and the commit of the block it was refused over (`refusedOver`). PURE. */
const isReadableRefusal = ({ asked, askedAt, refusedOver }: Look): boolean =>
  [asked, refusedOver].every((text) => text === undefined || typeof text === "string") && (askedAt === undefined || Number.isFinite(askedAt));

/** When the reviewer a look is of was started: later than the look's own time, `at`, for a re-review that stands in for an earlier one and keeps its look, which `startedAt` says (HEY-145). PURE. */
export const startOfLook = ({ at, startedAt }: Look): number => startedAt ?? at;

/**
 * Writes the memory whole, through a temporary file renamed over the last one, so a write that stops midway leaves that last one.
 *
 * @param path the memory file, as {@link reviewerMemoryPath} names it
 * @param memory what the pool remembers
 */
export function writeReviewerMemory(path: string, memory: ReviewerMemory): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(memoryFileOf(memory)));
  renameSync(`${path}.tmp`, path);
}

/**
 * The file's JSON value. Each of `reposts`, `rereviewed`, `seen`, `unclaimed`, `looks`, `refusals` and `carried` is written only when there is one, so a file
 * for a pool that re-posted nothing, re-reviewed nothing, saw no other instance, started every reviewer with its claim, started nothing, had no start herdr
 * refused, or carried no approval reads as it always did. `starts` is written only when there is one.
 *
 * @param memory what the pool remembers
 */
function memoryFileOf(memory: ReviewerMemory) {
  return { heads: Object.fromEntries(memory.heads), started: [...memory.started], resumed: [...memory.resumed],
    ...(memory.reposts.size > 0 ? { reposts: Object.fromEntries(memory.reposts) } : {}),
    ...(memory.rereviewed.size > 0 ? { rereviewed: [...memory.rereviewed] } : {}),
    ...(memory.seen.size > 0 ? { seen: Object.fromEntries(memory.seen) } : {}),
    ...(memory.unclaimed.size > 0 ? { unclaimed: Object.fromEntries(memory.unclaimed) } : {}),
    ...(memory.looks.size > 0 ? { looks: Object.fromEntries(memory.looks) } : {}),
    ...(memory.refusals.size > 0 ? { refusals: Object.fromEntries(memory.refusals) } : {}),
    ...(memory.carried.size > 0 ? { carried: Object.fromEntries(memory.carried) } : {}), ...(memory.starts.length > 0 ? { starts: memory.starts } : {}) };
}
