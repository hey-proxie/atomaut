/**
 * A wait for a number of free boxes, or for named ones (HEY-532), judged from the `boxes` and `leases` that `lease list --json` prints. A listing that does not say is unreadable, never "free". PURE.
 */
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { BoxAnswer, BoxCount, BoxedLease, BoxReading, BoxRow, BoxWait, KeptBox, ListedBox, OwnKeys } from "./box-wait.types.ts";
import type { Reading } from "./index.types.ts";

/** How long the boxes a woken run was given are kept from the other runs: long enough to take a lease. */
export const BOX_KEPT_MS = 600_000;

const MINUTE_MS = 60_000;

/** A lease of this kind is shared with captures and holds no box. */
const SHARED_KIND = "read";

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const isWords = (value: unknown): value is string | null => value === null || typeof value === "string";
const isName = (value: unknown): value is string => typeof value === "string" && value !== "";
const isListedBox = (row: unknown): row is ListedBox => isObject(row) && isName(row.box) && isWords(row.out) && isWords(row.trial);
const isShared = (lease: unknown): boolean => isObject(lease) && lease.kind === SHARED_KIND;
const hasLeaseWords = (lease: Record<string, unknown>): boolean => [lease.holder, lease.kind, lease.label].every((field) => typeof field === "string");
const isBoxedLease = (lease: unknown): lease is BoxedLease => isObject(lease) && hasLeaseWords(lease) && Array.isArray(lease.boxes) && lease.boxes.every(isName);
/** Whether a lease, the `item` of the list, names its boxes, or holds none that matter because it is shared. */
const isTellingLease = (item: unknown): boolean => isShared(item) || isBoxedLease(item);

/** Whether a box's `row` is free for the run, before the boxes kept for others are taken away. */
const isFree = (row: BoxRow): boolean => row.heldBy === null && row.out === null && row.trial === null;

/**
 * The reading of a box wait from the client's parsed answer.
 * @param wait the box wait
 * @param answer what `lease list --json` printed, parsed
 * @param ownKeys the run's own tickets
 */
export function boxReading(wait: BoxWait, answer: unknown, ownKeys: OwnKeys): Reading {
  const rows = rowsOf(answer, ownKeys);
  return typeof rows === "string" ? { wait, status: "unreadable", why: rows } : { wait, rows, kept: [], ...answerOf(wait.boxes, rows, []) };
}

/**
 * Every box of the listing as this run sees it, or the words saying why the listing cannot tell.
 * @param answer the client's parsed answer
 * @param ownKeys the run's own tickets, whose trial does not keep a box from it
 */
function rowsOf(answer: unknown, ownKeys: OwnKeys): readonly BoxRow[] | string {
  if (!isObject(answer) || !Array.isArray(answer.leases)) return "the lease list is not JSON with a list of leases";
  const listed = listedBoxesOf(answer);
  if (typeof listed === "string") return listed;
  const leases: unknown[] = answer.leases;
  if (!leases.every(isTellingLease)) return "the lease list has a lease that does not name its boxes";
  const held = leases.filter((lease) => !isShared(lease)).filter(isBoxedLease);
  return listed.map((row) => rowOf(row, held, ownKeys));
}

/**
 * The `boxes` of the listing, or why they cannot be used.
 * @param answer the client's parsed answer
 */
function listedBoxesOf(answer: Record<string, unknown>): readonly ListedBox[] | string {
  const { boxes, boxesUnread } = answer;
  if (boxes === null && typeof boxesUnread === "string") return boxesUnread;
  if (!Array.isArray(boxes)) return "the fleet's lease list does not say which boxes are free";
  const rows: unknown[] = boxes;
  return rows.every(isListedBox) && isEachOnce(rows) ? rows : "the lease list has a box that is not one row of box, out and trial";
}

const isEachOnce = (rows: readonly ListedBox[]): boolean => new Set(rows.map((row) => row.box)).size === rows.length;

/**
 * One listed box with who holds it, and its trial unless that is the run's own.
 * @param listed the box as the listing has it
 * @param held the leases that hold boxes
 * @param ownKeys the run's own tickets
 */
function rowOf(listed: ListedBox, held: readonly BoxedLease[], ownKeys: OwnKeys): BoxRow {
  const { box, out, trial } = listed;
  const holders = held.filter((lease) => lease.boxes.includes(box)).map((lease) => (lease.label === "" ? lease.holder : lease.label));
  return { box, out, heldBy: holders.length === 0 ? null : joinedOnce(holders), trial: trial === null || ownKeys.includes(trial) ? null : trial };
}

/** The `values`, each once, joined. */
const joinedOnce = (values: readonly string[]): string => [...new Set(values)].join(", ");

/**
 * What the wait comes to on these rows.
 * @param boxes how many boxes, or which
 * @param rows every box of the fleet
 * @param kept the boxes other runs were given
 */
function answerOf(boxes: BoxCount, rows: readonly BoxRow[], kept: readonly KeptBox[]): BoxAnswer {
  const taken = new Set(kept.map(({ box }) => box));
  const free = rows.filter((row) => isFree(row) && !taken.has(row.box)).map(({ box }) => box).toSorted((a, b) => a.localeCompare(b, "en", { numeric: true }));
  return typeof boxes === "number" ? countAnswer(boxes, free, rows.length) : namedAnswer(boxes, free, rows);
}

function countAnswer(count: number, free: readonly string[], total: number): BoxAnswer {
  if (count > total) return { status: "failed", given: [], why: `the fleet's listing has only ${boxesWord(total)}` };
  return free.length >= count ? { status: "finished", given: free.slice(0, count) } : { status: "pending", given: [] };
}

function namedAnswer(names: readonly string[], free: readonly string[], rows: readonly BoxRow[]): BoxAnswer {
  const unknown = names.filter((name) => rows.every(({ box }) => box !== name));
  if (unknown.length > 0) return { status: "failed", given: [], why: `the fleet's listing has no box named ${unknown.join(", ")}` };
  return names.every((name) => free.includes(name)) ? { status: "finished", given: names } : { status: "pending", given: [] };
}

const boxesWord = (count: number): string => `${count} ${count === 1 ? "box" : "boxes"}`;

/**
 * The reading judged again with the boxes other runs were given taken away. Any other reading is returned as it is.
 * @param reading one item as last read
 * @param kept the boxes other runs were given
 */
export function withKept(reading: Reading, kept: readonly KeptBox[]): Reading {
  if (!("rows" in reading)) return reading;
  const { wait, rows } = reading;
  return { wait, rows, kept, ...answerOf(wait.boxes, rows, kept) };
}

/**
 * The boxes running runs other than this one were given within {@link BOX_KEPT_MS}.
 * @param entries the queue's entries
 * @param ownKeys this run's tickets
 * @param now the time now, in ms
 */
export function keptByOthers(entries: readonly Entry[], ownKeys: OwnKeys, now: number): readonly KeptBox[] {
  const others = entries.filter((entry) => entry.phase === "running" && !ownKeys.includes(entry.ticket.key));
  const kept = others.flatMap((entry) => keptOf(entry, now));
  return new Map(kept.map((each) => [each.box, each])).values().toArray();
}

/**
 * The boxes one run was given, while they are still kept.
 * @param entry the run as the queue holds it
 * @param now the time now, in ms
 */
function keptOf(entry: Entry, now: number): readonly KeptBox[] {
  const given = entry.working?.boxesGiven;
  if (given === undefined || now - given.at >= BOX_KEPT_MS) return [];
  const who = entry.batch ?? entry.ticket.key;
  return given.boxes.map((box) => ({ box, who }));
}

/**
 * The sentence for the worker about a box reading.
 * @param subject the wait's subject, as the sentence opens with it
 * @param reading the box reading
 */
export function boxLine(subject: string, reading: BoxReading): string {
  const { why = "" } = reading;
  if (reading.status === "failed") return `${subject} can never happen: ${why}`;
  if (reading.status === "pending") return `${subject} is not there yet: ${boxDetail(reading)}`;
  return `${subject}: use ${reading.given.join(", ")}, kept for you for ${BOX_KEPT_MS / MINUTE_MS} minutes`;
}

/**
 * What a box reading says in brackets on the card, and after "is not there yet" in a prompt.
 * @param reading the box reading
 */
export function boxDetail(reading: BoxReading): string {
  const { wait, rows, kept, status, why = "" } = reading;
  if (status === "failed") return why;
  if (status === "finished") return "free";
  return typeof wait.boxes === "number" ? countWords(rows, kept) : namedWords(wait.boxes, rows, kept);
}

/**
 * Why a count of boxes is not there: how many are free and for whom they are kept, then what holds the others.
 * @param rows every box of the fleet
 * @param kept the boxes other runs were given
 */
function countWords(rows: readonly BoxRow[], kept: readonly KeptBox[]): string {
  const free = rows.filter(isFree);
  const parts = [`${free.length} free`, promisedWords(free, kept), ...takenWords(rows)];
  return parts.filter((part) => part !== "").join(", ");
}

/**
 * How many of the free boxes are kept, and for whom, or "" when none is.
 * @param free the free boxes
 * @param kept the boxes other runs were given
 */
function promisedWords(free: readonly BoxRow[], kept: readonly KeptBox[]): string {
  const promised = kept.filter(({ box }) => free.some((row) => row.box === box));
  if (promised.length === 0) return "";
  const share = promised.length === free.length ? "" : `${promised.length} `;
  return `${share}kept for ${joinedOnce(promised.map(({ who }) => who))}`;
}

/**
 * What the boxes that are not free are doing, each "" when no box is.
 * @param rows every box of the fleet
 */
function takenWords(rows: readonly BoxRow[]): string[] {
  const held = rows.flatMap((row) => (row.heldBy === null ? [] : [row.heldBy]));
  const unheld = rows.filter((row) => row.heldBy === null);
  const onTrial = unheld.filter((row) => row.trial !== null).length;
  const out = unheld.filter((row) => row.trial === null && row.out !== null).length;
  return [
    held.length === 0 ? "" : `${boxesWord(held.length)} held by ${joinedOnce(held)}`,
    onTrial === 0 ? "" : `${onTrial} on another ticket's trial`,
    out === 0 ? "" : `${out} not working`,
  ];
}

/**
 * Why each named box that is not free is not: with the box's name when more than one was asked for.
 * @param names the boxes waited for
 * @param rows every box of the fleet
 * @param kept the boxes other runs were given
 */
function namedWords(names: readonly string[], rows: readonly BoxRow[], kept: readonly KeptBox[]): string {
  const said = names.map((name) => ({ name, reason: reasonOf(name, rows, kept) })).filter(({ reason }) => reason !== null);
  return said.map(({ name, reason }) => (names.length === 1 ? reason : `${name} ${reason}`)).join("; ");
}

/**
 * Why one named box is not free, or null when it is. A name the listing lacks fails the wait before this is asked.
 * @param name the box
 * @param rows every box of the fleet
 * @param kept the boxes other runs were given
 */
function reasonOf(name: string, rows: readonly BoxRow[], kept: readonly KeptBox[]): string | null {
  const row = rows.find(({ box }) => box === name);
  if (row?.heldBy) return `held by ${row.heldBy}`;
  if (row?.trial) return `on ${row.trial}'s trial`;
  if (row?.out) return row.out;
  const holder = kept.find(({ box }) => box === name);
  return holder === undefined ? null : `kept for ${holder.who}`;
}

/**
 * The boxes a wake gives the run: those of each box reading that is over.
 * @param readings the readings the wake is made from
 */
export const givenBy = (readings: readonly Reading[]): readonly string[] => readings.flatMap((reading) => ("given" in reading && reading.status === "finished" ? reading.given : []));

/**
 * Whether a box the run was given is no longer free in these readings: the run that declares the same wait again then is not repeating a wait that ended.
 * @param given the boxes the run was given
 * @param readings the readings of the wait it declares again
 */
export const isGivenTaken = (given: readonly string[], readings: readonly Reading[]): boolean =>
  readings.some((reading) => "rows" in reading && reading.rows.some((row) => given.includes(row.box) && !isFree(row)));
