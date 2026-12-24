// @ts-check
/**
 * A leaf: relative imports of leaves only, because `org-retro.ts` imports this file and runs before any install.
 */
import { READY_LABEL } from "./claims/claim-labels.ts";
import { readRowsByLabel } from "./ticket-port/rows-by-label.ts";
import { asListJson } from "./ticket-port/rows-since.ts";
import type { RowsRun } from "./plugins/contracts/code-host-rows.ts";
import { rows } from "./plugins/rows.ts";
import { HOLD_LABEL_PREFIX } from "./claims/idle-claimant.ts";
import { LANE_PREFIX, NEEDS_CHAIRMAN_LABEL } from "./project/project-vocabulary.ts";
import { HAIKU_TIER_LABEL } from "./worker-profile.ts";

/** The `lane:` labels whose rows the Haiku rule excludes (`engineer-route.ts` refuses `lane:ceo` and `needs:chairman`; the orchestrator's rows reach the fleet). */
const EXCLUDED_LABELS = [`${LANE_PREFIX}ceo`, `${LANE_PREFIX}orchestrator`, NEEDS_CHAIRMAN_LABEL];

/** How many row names the printed line gives before it says how many more there are. */
export const LISTED_ROWS = 10;

/** More open `ready` rows than this in one tracker and the list may be cut short, which is a read the tool could not complete. */
export const ROW_LIST_LIMIT = 500;
const READ_TIMEOUT_MS = 90 * 1000;
const MAX_BUFFER = 64 * 1024 * 1024;

/** an open `ready` issue as `gh issue list --json number,title,body,labels,comments` returns it */
export type ReadyRow = { number: number, title?: string, body?: string | null, labels?: ({ name?: string } | string)[], comments?: ({ body?: string | null } | string)[] };
/** THE SEAM: one declared tracker. `key` is `""` for the project's own; `listRows` THROWS for a refused read. */
export type TrackerReader = { key: string, repo: string, listRows: () => ReadyRow[] };
/** `name` is how the row is written where two trackers meet: `#7` or `agent-org#7` */
export type UntieredRow = { number: number, name: string, title: string };
export type UntieredReady =
  | { status: "read", count: number, rows: UntieredRow[], apart: UntieredRow[] }
  | { status: "unknown", reads: string[] };

const FENCE = /^[ \t]*(```|~~~)/;
/** A line OPENING `Tier: sonnet -- ` and then at least one non-blank character: the reason the chairman's direction asks for. */
const TIER_LINE = /^[ \t]*Tier:[ \t]+sonnet[ \t]+--[ \t]+\S/i;

const labelNames = (row: ReadyRow): string[] => (row.labels ?? []).map((label) => (typeof label === "string" ? label : String(label?.name)));
const textOf = (entry: { body?: string | null } | string): string => (typeof entry === "string" ? entry : String(entry?.body ?? ""));

/** @param row @returns {boolean} a label the Haiku rule already excludes the row by */
const isExcluded = (row: ReadyRow): boolean => labelNames(row).some((label) => EXCLUDED_LABELS.includes(label) || label.startsWith(HOLD_LABEL_PREFIX));

/** @param err @returns {string} the first line, so a refusal is named and a stack is not printed */
const firstLine = (err: unknown): string => String((err as any)?.message ?? err).split("\n")[0];

/**
 * The row's name as the list writes it: `#7` when the tracker's key is empty (the project's own), `agent-org#7` otherwise, so two rows 7 are never one.
 * @param tracker the tracker the row is in
 * @param number the row's number
 */
const nameOf = (tracker: TrackerReader, number: number): string => `${tracker.key}#${number}`;

/**
 * Every untiered `ready` row of every tracker, or `unknown` naming each read that was refused. All trackers are read before the verdict, so the unknown names every
 * unreadable one and not the first. Every declared tracker is read, because a row filed in a second tracker has a number the first one also has, so one tracker alone counts half the stock.
 * A read the tool could not make is `unknown`, never 0, because absence is not proof; so is a read with no declared tracker at all.
 * @param opts the declared trackers
 * @param opts.trackers the trackers to read, each with its row reader
 */
export function untieredReadyRows({ trackers }: { trackers: TrackerReader[]; }): UntieredReady {
  if (trackers.length === 0) return { status: "unknown", reads: ["the declared trackers (none is declared)"] };
  const rows: UntieredRow[] = [];
  const apart: UntieredRow[] = [];
  const refused: string[] = [];
  for (const tracker of trackers) noteTrackerReadyRows({ tracker, refused, rows, apart });
  if (refused.length > 0) return { status: "unknown", reads: refused };
  return { status: "read", count: rows.length, rows, apart };
}

function noteTrackerReadyRows({ tracker, refused, rows, apart }: { tracker: TrackerReader; refused: string[]; rows: UntieredRow[]; apart: UntieredRow[]; }): void {
  const where = tracker.repo;
  const listed = listedReadyRowsOf({ tracker, where, refused });
  if (listed.length >= ROW_LIST_LIMIT) {
    refused.push(`the ready rows of ${where} (${listed.length} rows reached the ${ROW_LIST_LIMIT} limit, so the list may be cut short)`);
    return;
  }
  for (const row of listed) noteReadyRow({ row, tracker, refused, rows, apart });
}

function listedReadyRowsOf({ tracker, where, refused }: { tracker: TrackerReader; where: string; refused: string[]; }): ReadyRow[] {
  try {
    return tracker.listRows();
  } catch (err) {
    refused.push(`the ready rows of ${where} (${firstLine(err)})`);
    return [];
  }
}

/**
 * A row the Haiku rule already excludes (`lane:ceo`, `lane:orchestrator`, `needs:chairman`, `hold:*`) is listed apart and not counted, and only one with no decision is listed, since a decided row is not one anybody needs to look at.
 * So the list answers what the count would be if the rule excluded nothing.
 * @param reading one row of one tracker, with the lists it fills
 * @param reading.row the row being noted
 * @param reading.tracker the tracker the row is in
 * @param reading.refused receives the reads that could not be made
 * @param reading.rows the untiered rows counted
 * @param reading.apart the untiered rows listed apart
 */
function noteReadyRow({ row, tracker, refused, rows, apart }: { row: ReadyRow; tracker: TrackerReader; refused: string[]; rows: UntieredRow[]; apart: UntieredRow[]; }): void {
  if (!Array.isArray(row.labels) || !Array.isArray(row.comments)) {
    refused.push(`the ${Array.isArray(row.labels) ? "comments" : "labels"} of ${nameOf(tracker, row.number)} in ${tracker.repo}`);
    return;
  }
  if (!labelNames(row).includes(READY_LABEL) || hasTierDecision(row)) return;
  const listedRow = { number: row.number, name: nameOf(tracker, row.number), title: String(row.title ?? "") };
  (isExcluded(row) ? apart : rows).push(listedRow);
}

/**
 * The decision is a field, not a sentence, so the label or a `Tier: sonnet -- <reason>` line counts, and `Tier: sonnet --` with nothing after it is a decision nobody made.
 * @param row the row to read
 * @returns the row has made a tier decision: the label, or the line in its body or a comment
 */
export function hasTierDecision(row: ReadyRow): boolean {
  return labelNames(row).includes(HAIKU_TIER_LABEL)
    || hasTierLine(String(row.body ?? ""))
    || (row.comments ?? []).some((comment) => hasTierLine(textOf(comment)));
}

/** @param text @returns {boolean} some line outside every fenced code block opens `Tier: sonnet -- <reason>` */
function hasTierLine(text: string): boolean {
  let fenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (FENCE.test(line)) fenced = !fenced;
    else if (!fenced && TIER_LINE.test(line)) return true;
  }
  return false;
}

/** The previous gate tick's reading: its count, or `null` when that tick's read was `unknown` (or this is the first tick). */
export type UntieredMemory = { count: number | null };
/** Kept in the state dir (`stateEntryPath("")`), beside `dora-reading.json`. */
export const UNTIERED_MEMORY_FILE = "untiered-ready-reading.json";

/** @param kept the parsed file @returns {UntieredMemory} anything that is not `{ count: <non-negative integer> }` is no count */
export function parseUntieredMemory(kept: unknown): UntieredMemory {
  const count = (kept as { count?: unknown } | null)?.count;
  return { count: typeof count === "number" && Number.isInteger(count) && count >= 0 ? count : null };
}

/**
 * By tracker (the project's own first), then row number.
 * @param left a row
 * @param right the row to compare it with
 * @returns negative, zero or positive, as a sort comparator needs
 */
const byTrackerThenNumber = (left: UntieredRow, right: UntieredRow): number => {
  const trackerOf = (row: UntieredRow) => row.name.slice(0, row.name.lastIndexOf("#"));
  const [leftTracker, rightTracker] = [trackerOf(left), trackerOf(right)];
  return leftTracker === rightTracker ? left.number - right.number : leftTracker < rightTracker ? -1 : 1;
};

/** @param rows @returns {string} the rows' names, sorted, so the same stock is the same key in any order */
export const untieredSweepKey = (rows: UntieredRow[]): string => [...rows].sort(byTrackerThenNumber).map((r) => r.name).join(",");

/**
 * Is the sweep owed this tick, and what is the memory to keep? Pure. `rows` is the stock to name, sorted, or `null` when nothing is offered.
 * The sweep is owed only when the count is above zero on this tick and on the one before, so a stock that exists for one tick is a row being filed and not a backlog. `unknown` never offers and is remembered as no count, so an unread tick between two above-zero ones breaks the run.
 * @param ready this tick's reading
 * @param previous the last tick's, `null` when there is none
 */
export function untieredOffer(ready: UntieredReady | null | undefined, previous: UntieredMemory | null): { rows: UntieredRow[] | null; memory: UntieredMemory; } {
  if (ready === null || ready === undefined || ready.status !== "read") return { rows: null, memory: { count: null } };
  const owed = ready.count > 0 && (previous?.count ?? 0) > 0;
  return { rows: owed ? [...ready.rows].sort(byTrackerThenNumber) : null, memory: { count: ready.count } };
}

const names = (rows: UntieredRow[]): string => rows.slice(0, LISTED_ROWS).map((r) => r.name).join(", ") + (rows.length > LISTED_ROWS ? `, and ${rows.length - LISTED_ROWS} more` : "");

/**
 * The printed lines: the number and the first ten rows, or the reads that made it unknown.
 * @param ready `null`/`undefined` is a read nobody made, which is `unknown` too
 * @returns
 */
export function untieredLines(ready: UntieredReady | null | undefined): string[] {
  const label = `Ready rows with no tier decision (no \`${HAIKU_TIER_LABEL}\` label, no \`Tier: sonnet -- <reason>\` line)`;
  if (ready === null || ready === undefined) return [`- ${label}: unknown (the trackers were not read)`];
  if (ready.status === "unknown") return [`- ${label}: unknown (could not read ${ready.reads.join("; ")})`];
  const apart = ready.apart.length === 0 ? "" : `; listed apart, not counted (lane:ceo, lane:orchestrator, needs:chairman or hold:*): ${names(ready.apart)}`;
  if (ready.count === 0) return [`- ${label}: 0${apart}`];
  return [`- ${label}: ${ready.count}: first ${Math.min(ready.count, LISTED_ROWS)}: ${names(ready.rows)}${apart}`];
}

/**
 * The code host's own runner with this read's bound and buffer, its stderr kept to the failure.
 * @param args the code host's arguments
 * @returns the command's output
 */
const ghRead: RowsRun = (args) => rows().runnerWith({ timeoutMs: READ_TIMEOUT_MS, maxBuffer: MAX_BUFFER, echo: false })(args);

/**
 * THE REAL READER of one declared tracker: its open `ready` rows (a connection read), carrying the fields read. A failure throws; `untieredReadyRows` names it.
 * The ready list is a connection, never a search: `gh issue list --label` was sent as a GitHub search.
 * @param tracker `repo` is `owner/name` @returns {TrackerReader}
 * @param tracker.key the string
 * @param tracker.repo `repo` is `owner/name` @returns {TrackerReader}
 */
export function ghReadyReader({ key, repo }: { key: string; repo: string; }): TrackerReader {
  return {
    key,
    repo,
    listRows: () => readRowsByLabel({ label: READY_LABEL, state: "OPEN", repo, run: ghRead,
      select: "number title body labels(first:50){nodes{name}} comments(first:100){nodes{body}}" }).map(asListJson) as ReadyRow[],
  };
}
