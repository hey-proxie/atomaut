// @ts-check
/**
 * The filings the board holds, as data (HEY-160): `held-filings.json` in the board's state directory, written by the filing pass (`sweep.ts`) and only by it, beside the `filing-held` signals it also writes. The signals say
 * that something is held, in words; this file says what, so that a route and the MCP tools can list a held filing, act on it by its id, and show one defect found by several workers once.
 *
 * What it holds: one entry for each id held this pass, and the entries of earlier passes that a person has marked (`marks.ts`), so that a released or dismissed filing can still be listed with its title.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { isSeverity, mostSerious } from "../drain-order.ts";
import { WRITER_REQUEST_PREFIX } from "../ledger.ts";
import type { HeldEntry, HeldGroup, HeldWhy, Likeness } from "./held.types.ts";
import { isSamePlace } from "./place.ts";

/** The file's name in the board's state directory, the pass's to write: a run that names it is refused by the ticket hook. */
export const HELD_FILE = "held-filings.json";

/** Why a filing is held: the daily cap, a tracker at its issue limit, a finding in an escalation item's area, one that names no rule and was seen on one page or in one reading only (HEY-523), a finding about another board's repository, a try the tracker did not take, which the board makes again, a request the ticket writer has no room for yet (HEY-265), a finding a rule of `tickets.filing.gather` matches (HEY-609), or a reason that several places of finished tickets share (HEY-656). */
export const HELD_WHYS = ["cap", "tracker-full", "escalation", "moved", "retry", "writer", "one-page", "one-reading", "gathered", "same-reason"] as const;

/**
 * Whether a filing held for `why` names no rule and was seen once, so that a person decides it (HEY-523).
 * @param why why it is held
 */
export const isSeenOnce = (why: HeldWhy): boolean => why === "one-page" || why === "one-reading";

/**
 * Whether a filing held for `why` is never filed by the daily pass, so it is no backlog: one seen once (HEY-523), one gathered for a rule (HEY-609), or a shared reason (HEY-656).
 * @param why why it is held
 */
export const isNeverDrained = (why: HeldWhy): boolean => isSeenOnce(why) || why === "gathered" || why === "same-reason";

/** What joins two held titles. A constant, not a setting: tuned on the 51 titles a host held on 2026-12-17 (`held.test.ts`). */
export const HELD_LIKENESS: Likeness = { sharedTokens: 3, similarity: 0.45 };

/** The words no title is told apart by. */
const STOP_WORDS: ReadonlySet<string> = new Set([
  "a", "an", "the", "of", "to", "in", "on", "at", "by", "for", "from", "with", "without", "and", "or", "but", "if", "so", "as", "is", "are", "was", "were", "be", "been", "it", "its", "this", "that", "these", "those",
  "not", "no", "never", "does", "do", "did", "has", "have", "had", "can", "cannot", "will", "than", "then", "when", "while", "after", "before", "found", "worker", "workers", "whatever", "also", "still", "any", "each", "one",
]);

/** A Conventional Commits prefix at the start of a title: `fix(scope):`. */
const COMMIT_PREFIX = /^[a-z]+(?:\([^)]*\))?!?:\s*/;

/**
 * `entries` as groups of the same defect: two entries of one class join when their titles are alike (see {@link doesJoin}) or they are at the same place (`place.ts`), and a group is every entry joined to another by any chain of such pairs that keeps two findings of one worker apart. The groups come in the order of
 * their first members, and the member that stands for a group comes first in it, then the others in the order of `entries`. PURE.
 * @param entries the held filings, in the order the pass held them
 */
export function groupHeld(entries: readonly HeldEntry[]): HeldGroup[] {
  const tokens = entries.map(({ title }) => tokensOf(title));
  const weights = weightsOf(tokens);
  const indexes = entries.map((_, index) => index);
  const canJoin = (one: number, two: number): boolean => classOf(entries[one]) === classOf(entries[two]) && !isSameFinder(entries[one], entries[two]);
  const pairs = indexes.flatMap((one) => indexes.filter((two) => two > one && canJoin(one, two)).map((two) => [one, two] as const));
  let labels = indexes;
  const alike = pairs.filter(([one, two]) => doesJoin([tokens[one], tokens[two]], weights, HELD_LIKENESS));
  const placed = pairs.filter(([one, two]) => isSamePlace(entries[one].place, entries[two].place));
  for (const [one, two] of [...alike, ...placed]) if (!haveOneFinder(entries, labels, [one, two])) labels = relabelled(labels, one, two);
  return [...new Set(labels)].map((label) => groupOf(entries.filter((_, index) => labels[index] === label)));
}

/** `labels` with the group of `two` taken into the group of `one`. PURE. */
const relabelled = (labels: readonly number[], one: number, two: number): number[] => labels.map((label) => (label === labels[two] ? labels[one] : label));

/**
 * Whether one worker found a member of each of the two groups that `pair` stands in, which a join must not make one: a third finding alike or at the place of both would chain them (HEY-265). PURE.
 * @param entries the held filings
 * @param labels the group of each
 * @param pair two of them
 */
function haveOneFinder(entries: readonly HeldEntry[], labels: readonly number[], pair: readonly [number, number]): boolean {
  const [mine, theirs] = pair.map((index) => entries.filter((_, each) => labels[each] === labels[index]));
  return labels[pair[0]] !== labels[pair[1]] && mine.some((one) => theirs.some((other) => isSameFinder(one, other)));
}

/**
 * The group of `members`, the oldest of which stands for it: seen sooner, and a filing never seen after one that was. PURE.
 * @param members the held filings of one group
 */
export function groupOf(members: readonly HeldEntry[]): HeldGroup {
  let oldest = members[0];
  for (const entry of members.slice(1)) if (isOlderThan(entry, oldest)) oldest = entry;
  const { id, title, why, escalation, since, rule } = oldest;
  const severity = mostSerious(members.map((member) => member.severity));
  return { id, title, why, escalation, since, ...(severity !== undefined && { severity }), ...(rule !== undefined && { rule }), members: [oldest, ...members.filter((member) => member !== oldest)].map((member) => ({ id: member.id, runKey: member.runKey, title: member.title })) };
}

/**
 * Whether `entry` was seen sooner than `other`, a filing never seen counting as the newest.
 * @param entry a held filing
 * @param other another held filing
 */
const isOlderThan = (entry: HeldEntry, other: HeldEntry): boolean => (entry.since ?? Infinity) < (other.since ?? Infinity);

/**
 * Whether one worker found both: it wrote them as two findings, so they are two, however alike their titles (HEY-265).
 * @param entry a held filing
 * @param other another held filing
 */
const isSameFinder = (entry: HeldEntry, other: HeldEntry): boolean => entry.runKey !== null && entry.runKey === other.runKey;

/**
 * The class `entry` groups within: a needs-you finding is never folded into a waiting one, nor one sent to another board. A detector's item (two stalled pull requests differ only in a number) and a request to the ticket writer (which
 * no ticket stands for) are each a class of their own, so only workers' findings are ever filed as one (HEY-265). So is each gathered finding: titles that differ only in a page number look alike, and a merge needs every id (HEY-609). So is a shared reason (HEY-656).
 * @param entry a held filing
 */
function classOf(entry: HeldEntry): string {
  if (entry.runKey === null || entry.id.startsWith(WRITER_REQUEST_PREFIX) || isAlone(entry)) return entry.id;
  return entry.why === "escalation" || entry.why === "moved" || isSeenOnce(entry.why) ? entry.why : "waiting";
}

const isAlone = ({ why }: HeldEntry): boolean => why === "gathered" || why === "same-reason";

/**
 * Whether the two titles of `pair`, as tokens, are the same finding: they share enough tokens, and the weight they share is enough of the lighter title's. PURE.
 * @param pair the tokens of two titles
 * @param weights the weight of each token
 * @param least how much the two must have in common
 */
export function doesJoin(pair: readonly [ReadonlySet<string>, ReadonlySet<string>], weights: ReadonlyMap<string, number>, least: Likeness): boolean {
  const [one, other] = pair;
  const total = (tokens: ReadonlySet<string>): number => [...tokens].reduce((sum, token) => sum + (weights.get(token) ?? 0), 0);
  const shared = [...one].filter((token) => other.has(token));
  if (shared.length < least.sharedTokens) return false;
  return total(new Set(shared)) / Math.min(total(one), total(other)) >= least.similarity;
}

/**
 * The weight of each token of `titles`, `ln(1 + N / df)`: a token most titles hold counts for little, one only a few hold for much. PURE.
 * @param titles the tokens of each held title
 */
export function weightsOf(titles: readonly ReadonlySet<string>[]): ReadonlyMap<string, number> {
  const frequency = new Map<string, number>();
  for (const tokens of titles) for (const token of tokens) frequency.set(token, (frequency.get(token) ?? 0) + 1);
  return new Map([...frequency].map(([token, df]) => [token, Math.log(1 + titles.length / df)]));
}

/**
 * The tokens of `title`: lower-cased, without a leading commit prefix, split on anything outside `[a-z0-9._-]`, trimmed of the punctuation at their ends, without stop words, and without one-character tokens that hold no digit. PURE.
 * @param title a filing's title
 */
export function tokensOf(title: string): ReadonlySet<string> {
  const words = title.toLowerCase().replace(COMMIT_PREFIX, "").split(/[^a-z0-9._-]+/).map((word) => word.replaceAll(/^[._-]+|[._-]+$/g, ""));
  return new Set(words.filter((word) => word !== "" && !STOP_WORDS.has(word) && (word.length > 1 || /\d/.test(word))));
}

/**
 * The path of the held filings in `stateDirectory`.
 * @param stateDirectory the board's state directory
 */
export const heldPath = (stateDirectory: string): string => join(stateDirectory, HELD_FILE);

const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether `value` is one entry as {@link saveHeld} writes it. */
const isEntry = (value: unknown): value is HeldEntry => isPlainObject(value) && typeof value.id === "string" && typeof value.title === "string" && (value.runKey === null || typeof value.runKey === "string")
  && HELD_WHYS.includes(value.why as HeldWhy) && (value.escalation === null || typeof value.escalation === "string") && (value.since === null || typeof value.since === "number") && (value.severity === undefined || isSeverity(value.severity))
  && isGatheredPart(value) && areOptionalParts(value);

const areOptionalParts = ({ place, tickets, places }: Record<string, unknown>): boolean => (place === undefined || isPlace(place)) && [tickets, places].every((each) => each === undefined || isTexts(each));

const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every((each) => typeof each === "string");

/** Whether `value` is a place as `placeOf` makes it. */
const isPlace = (value: unknown): boolean => isPlainObject(value) && isTexts(value.files) && isTexts(value.names) && isTexts(value.paths);

/** Whether what only a gathered entry holds, its `rule`, its `repositories` and `moved`, is as {@link saveHeld} writes it, or absent. */
const isGatheredPart = ({ rule, repositories, moved }: Record<string, unknown>): boolean => (rule === undefined || typeof rule === "string") && (moved === undefined || moved === true)
  && (repositories === undefined || isTexts(repositories));

/**
 * The held filings in `stateDirectory`, none for a missing file. A file that cannot be read THROWS.
 * @param stateDirectory the board's state directory
 */
export function loadHeld(stateDirectory: string): HeldEntry[] {
  const path = heldPath(stateDirectory);
  if (!existsSync(path)) return [];
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(parsed) || !parsed.every(isEntry)) throw new Error(`${path} is not a list of the board's held filings`);
  return parsed;
}

/**
 * Write `entries` in `stateDirectory`: to a temporary file beside the file, then renamed over it.
 * @param stateDirectory the board's state directory
 * @param entries the held filings
 */
export function saveHeld(stateDirectory: string, entries: readonly HeldEntry[]): void {
  const path = heldPath(stateDirectory);
  const next = `${path}.next`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(next, `${JSON.stringify(entries, null, 2)}\n`);
  renameSync(next, path);
}
