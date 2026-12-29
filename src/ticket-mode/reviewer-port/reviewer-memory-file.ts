/**
 * The pool's memory of its reviewers, as the file `reviewerMemoryPath` names holds it: what `ReviewerMemory` keeps, how `readReviewerMemory` reads that
 * file back, and how `writeReviewerMemory` writes it.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { isRecord } from "../../lib/values/is-record.ts";
import type { Blocked, Carried, EntryGuard, HeadKey, Look, MemoryData, MemoryFields, MemoryFileRead, MemoryRead, Repost, ReviewerMemory, StartRefusal } from "./reviewer-memory-file.types.ts";
import { isReviewerStart } from "./reviewer-restarts.ts";
import type { ReviewerStart } from "./reviewer-restarts.types.ts";

/**
 * Where a pool keeps what it remembers of its reviewers: `tickets/reviewers.json` under the state directory.
 *
 * @param stateDirectory the state directory the pool keeps its state in
 */
export function reviewerMemoryPath(stateDirectory: string): string {
  return join(stateDirectory, "tickets", "reviewers.json");
}

/**
 * The pull request and the head a `url@head` key of the memory names (A11-241). A pull request's address holds no `@`, so the last one splits them.
 *
 * @param key the `url@head` key
 */
export function splitHeadKey(key: string): HeadKey {
  const at = key.lastIndexOf("@");
  return { url: key.slice(0, at), head: key.slice(at + 1) };
}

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

function readMemoryFile(path: string): MemoryFileRead {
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
function memoryOf(data: unknown): MemoryRead {
  const fields: MemoryFields = isRecord(data) ? data : {};
  const reposts: unknown = fields.reposts ?? {};
  const rereviewed: unknown = fields.rereviewed ?? [];
  if (!isMemoryData(fields, reposts, rereviewed)) {
    throw new Error("not a reviewer memory");
  }
  return { memory: { heads: new Map(Object.entries(fields.heads) as [string, string][]), started: new Set(fields.started), resumed: new Set(fields.resumed),
    reposts: new Map(Object.entries(reposts as Record<string, Repost>)), rereviewed: new Set(rereviewed as string[]),
    seen: new Map(entriesOf(fields.seen, (at): at is number => typeof at === "number" && Number.isFinite(at))), unclaimed: new Map(entriesOf(fields.unclaimed, (reason): reason is string => typeof reason === "string")),
    looks: new Map(entriesOf(fields.looks, isLook)), refusals: new Map(entriesOf(fields.refusals, isRefusal)), carried: new Map(entriesOf(fields.carried, isCarried)), starts: startsOf(fields.starts) }, unreadable: false };
}

function entriesOf<T>(value: unknown, isT: EntryGuard<T>): [string, T][] {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? Object.entries(value).filter((entry): entry is [string, T] => isT(entry[1])) : [];
}

function isLook(value: unknown): value is Look {
  return value !== null && typeof value === "object" && Number.isFinite((value as Look).at) && typeof (value as Look).body === "string"
    && ((value as Look).decisions === undefined || typeof (value as Look).decisions === "string") && ((value as Look).plan === undefined || typeof (value as Look).plan === "string")
    && ((value as Look).decided === undefined || typeof (value as Look).decided === "string") && isReadableRefusal(value as Look)
    && isReadableRereview(value as Look) && isReadableAnswer(value as Look) && ((value as Look).seat === undefined || typeof (value as Look).seat === "string");
}

function isRefusal(value: unknown): value is StartRefusal {
  return value !== null && typeof value === "object" && typeof (value as StartRefusal).reason === "string"
    && Number.isSafeInteger((value as StartRefusal).count) && (value as StartRefusal).count >= 1;
}

function isCarried(value: unknown): value is Carried {
  return value !== null && typeof value === "object" && typeof (value as Carried).from === "string" && typeof (value as Carried).review === "string"
    && Number.isFinite((value as Carried).at) && ((value as Carried).asked === undefined || Number.isFinite((value as Carried).asked));
}

/** Whether the parsed `data` is a reviewer memory: `heads` is a map of strings, `started`, `resumed` and `rereviewed` are lists of strings, and `reposts` is a map of well-formed re-posts. PURE. */
function isMemoryData(data: MemoryFields, reposts: unknown, rereviewed: unknown): data is MemoryData {
  return data.heads !== null && typeof data.heads === "object"
    && Object.values(data.heads).every((head) => typeof head === "string") && isStringList(data.started) && isStringList(data.resumed) && isStringList(rereviewed)
    && reposts !== null && typeof reposts === "object" && Object.values(reposts).every(isRepost);
}

/** Whether `value` is a list of strings. PURE. */
function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/** Whether `value` is a well-formed re-post record. PURE. */
function isRepost(value: unknown): boolean {
  return isRecord(value) && typeof value.attempts === "number" && Number.isSafeInteger(value.attempts) && value.attempts >= 0
    && (value.reason === undefined || typeof value.reason === "string") && (value.fresh === undefined || value.fresh === true) && (value.retryAt === undefined || Number.isFinite(value.retryAt))
    && (value.since === undefined || Number.isFinite(value.since)) && (value.blocked === undefined || isBlocked(value.blocked));
}

/** Whether `value` is a well-formed record of a blocked review. PURE. */
function isBlocked(value: unknown): value is Blocked {
  return isRecord(value) && (value.fault === "acceptance" || value.fault === "environment") && typeof value.command === "string" && typeof value.reason === "string"
    && Number.isFinite(value.at) && (value.asked === undefined || Number.isFinite(value.asked)) && (value.misses === undefined || isStringList(value.misses));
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

/** Whether what a look keeps of a person's answer reads as one: when it was first seen (`answeredAt`), and the kept ask it was given to (`answeredAsk`). PURE. */
const isReadableAnswer = ({ answeredAt, answeredAsk }: Look): boolean =>
  (answeredAt === undefined || Number.isFinite(answeredAt)) && (answeredAsk === undefined || (typeof answeredAsk?.text === "string" && Number.isFinite(answeredAsk.at)));

/** When the reviewer a look is of was started: later than the look's own time, `at`, for a re-review that stands in for an earlier one and keeps its look, which `startedAt` says (HEY-145). PURE. */
export const startOfLook = ({ at, startedAt = at }: Look): number => startedAt;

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
    ...(memory.reposts.size > 0 && { reposts: Object.fromEntries(memory.reposts) }),
    ...(memory.rereviewed.size > 0 && { rereviewed: [...memory.rereviewed] }),
    ...(memory.seen.size > 0 && { seen: Object.fromEntries(memory.seen) }),
    ...(memory.unclaimed.size > 0 && { unclaimed: Object.fromEntries(memory.unclaimed) }),
    ...(memory.looks.size > 0 && { looks: Object.fromEntries(memory.looks) }),
    ...(memory.refusals.size > 0 && { refusals: Object.fromEntries(memory.refusals) }),
    ...(memory.carried.size > 0 && { carried: Object.fromEntries(memory.carried) }), ...(memory.starts.length > 0 && { starts: memory.starts }) };
}
