// @ts-check
/**
 * The filings the board holds, as data (HEY-160): `held-filings.json` in the board's state directory, written by the filing pass (`sweep.ts`) and only by it, beside the `filing-held` signals it also writes. The signals say
 * that something is held, in words; this file says what, so that a route and the MCP tools can list a held filing, act on it by its id, and show one defect found by several workers once.
 *
 * What it holds: one entry for each id held this pass, and the entries of earlier passes that a person has marked (`marks.ts`), so that a released or dismissed filing can still be listed with its title.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isSeverity, mostSerious, type Severity } from "./drain-order.ts";
import { WRITER_REQUEST_PREFIX } from "./ledger.ts";

/** The file's name in the board's state directory, the pass's to write: a run that names it is refused by the ticket hook. */
export const HELD_FILE = "held-filings.json";

/** Why a filing is held: the daily cap, a tracker at its issue limit, a finding in an escalation item's area, a finding sent to the board that owns a moved repository, a try the tracker did not take, which the board makes again, or a request the ticket writer has no room for yet (HEY-265). */
export const HELD_WHYS = ["cap", "tracker-full", "escalation", "moved", "retry", "writer"] as const;
export type HeldWhy = (typeof HELD_WHYS)[number];

/** What says one filing is held, apart from its id: its title, the run whose worker found it (null for the board's own detector), why, the escalation item it names, and its severity when it has one. */
export type HeldMeta = Readonly<{ title: string; runKey: string | null; why: HeldWhy; escalation: string | null; severity?: Severity }>;

/** One held filing, and since when the board has seen it. */
export type HeldEntry = HeldMeta & Readonly<{ id: string; since: number | null }>;

/** One member of a group: a held filing, and the run that found it. */
export type HeldMember = Readonly<{ id: string; runKey: string | null; title: string }>;

/** Held filings that say the same thing: the oldest member's id and title stand for the group, and its severity is its most serious member's. */
export type HeldGroup = Readonly<{ id: string; title: string; members: readonly HeldMember[]; why: HeldWhy; escalation: string | null; since: number | null; severity?: Severity }>;

/** The least two titles must have in common to be the same finding: how many tokens they share, and how much of the lighter title's weight those are. */
export type Likeness = Readonly<{ sharedTokens: number; similarity: number }>;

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
 * `entries` as groups of the same defect: two entries of one class join when their titles are alike (see {@link joins}), and a group is every entry joined to another by any chain of such pairs. The groups come in the order of
 * their first members, and the member that stands for a group comes first in it, then the others in the order of `entries`. PURE.
 * @param entries the held filings, in the order the pass held them
 */
export function groupHeld(entries: readonly HeldEntry[]): HeldGroup[] {
  const tokens = entries.map(({ title }) => tokensOf(title));
  const weights = weightsOf(tokens);
  const indexes = entries.map((_, index) => index);
  const alike = (one: number, two: number): boolean => classOf(entries[one]) === classOf(entries[two]) && !isSameFinder(entries[one], entries[two]) && joins([tokens[one], tokens[two]], weights, HELD_LIKENESS);
  const pairs = indexes.flatMap((one) => indexes.filter((two) => two > one && alike(one, two)).map((two) => [one, two] as const));
  const labels = pairs.reduce((each, [one, two]) => each.map((label) => (label === each[two] ? each[one] : label)), indexes);
  return [...new Set(labels)].map((label) => groupOf(entries.filter((_, index) => labels[index] === label)));
}

/**
 * The group of `members`, the oldest of which stands for it: seen sooner, and a filing never seen after one that was. PURE.
 * @param members the held filings of one group
 */
export function groupOf(members: readonly HeldEntry[]): HeldGroup {
  const oldest = members.reduce((best, entry) => (olderThan(entry, best) ? entry : best));
  const { id, title, why, escalation, since } = oldest;
  const severity = mostSerious(members.map((member) => member.severity));
  return { id, title, why, escalation, since, ...(severity === undefined ? {} : { severity }), members: [oldest, ...members.filter((member) => member !== oldest)].map((member) => ({ id: member.id, runKey: member.runKey, title: member.title })) };
}

/**
 * Whether `entry` was seen sooner than `other`, a filing never seen counting as the newest.
 * @param entry a held filing
 * @param other another held filing
 */
const olderThan = (entry: HeldEntry, other: HeldEntry): boolean => (entry.since ?? Number.POSITIVE_INFINITY) < (other.since ?? Number.POSITIVE_INFINITY);

/**
 * Whether one worker found both: it wrote them as two findings, so they are two, however alike their titles (HEY-265).
 * @param entry a held filing
 * @param other another held filing
 */
const isSameFinder = (entry: HeldEntry, other: HeldEntry): boolean => entry.runKey !== null && entry.runKey === other.runKey;

/**
 * The class `entry` groups within: a needs-you finding is never folded into a waiting one, nor one sent to another board. A detector's item (two stalled pull requests differ only in a number) and a request to the ticket writer (which
 * no ticket stands for) are each a class of their own, so only workers' findings are ever filed as one (HEY-265).
 * @param entry a held filing
 */
function classOf(entry: HeldEntry): string {
  if (entry.runKey === null || entry.id.startsWith(WRITER_REQUEST_PREFIX)) return entry.id;
  return entry.why === "escalation" || entry.why === "moved" ? entry.why : "waiting";
}

/**
 * Whether the two titles of `pair`, as tokens, are the same finding: they share enough tokens, and the weight they share is enough of the lighter title's. PURE.
 * @param pair the tokens of two titles
 * @param weights the weight of each token
 * @param least how much the two must have in common
 */
export function joins(pair: readonly [ReadonlySet<string>, ReadonlySet<string>], weights: ReadonlyMap<string, number>, least: Likeness): boolean {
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
  const words = title.toLowerCase().replace(COMMIT_PREFIX, "").split(/[^a-z0-9._-]+/).map((word) => word.replace(/^[._-]+|[._-]+$/g, ""));
  return new Set(words.filter((word) => word !== "" && !STOP_WORDS.has(word) && (word.length > 1 || /\d/.test(word))));
}

/**
 * The path of the held filings in `stateDir`.
 * @param stateDir the board's state directory
 */
export const heldPath = (stateDir: string): string => join(stateDir, HELD_FILE);

const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether `value` is one entry as {@link saveHeld} writes it. */
const isEntry = (value: unknown): value is HeldEntry => isPlainObject(value) && typeof value.id === "string" && typeof value.title === "string" && (value.runKey === null || typeof value.runKey === "string")
  && HELD_WHYS.includes(value.why as HeldWhy) && (value.escalation === null || typeof value.escalation === "string") && (value.since === null || typeof value.since === "number") && (value.severity === undefined || isSeverity(value.severity));

/**
 * The held filings in `stateDir`, none for a missing file. A file that cannot be read THROWS.
 * @param stateDir the board's state directory
 */
export function loadHeld(stateDir: string): HeldEntry[] {
  const path = heldPath(stateDir);
  if (!existsSync(path)) return [];
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(parsed) || !parsed.every(isEntry)) throw new Error(`${path} is not a list of the board's held filings`);
  return parsed;
}

/**
 * Write `entries` in `stateDir`: to a temporary file beside the file, then renamed over it.
 * @param stateDir the board's state directory
 * @param entries the held filings
 */
export function saveHeld(stateDir: string, entries: readonly HeldEntry[]): void {
  const path = heldPath(stateDir);
  const next = `${path}.next`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(next, `${JSON.stringify(entries, null, 2)}\n`);
  renameSync(next, path);
}
