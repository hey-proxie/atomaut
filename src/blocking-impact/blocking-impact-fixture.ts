/**
 * The shared fixture of the blocking-impact tests: the clock, the shelved rows and their holders, the keyed tracker's resolver, and the ticks run over a scratch directory.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FAILURE_LEDGER_FILE, parseFailureLedger } from "../failures/failure-ledger.ts";
import { blockingImpactTick, resolverOf, type Held, type Ref, type Shelved } from "../blocking-impact.ts";

export const T0 = Date.parse("2026-10-09T10:00:00Z");
export const MINUTE = 60_000;
export const B4_ROW = (held: number) => `overlaps the Region of #${held}, a row already claimed (\`in-progress\`) that has no open pull request declaring \`Closes #${held}\` yet, and which declares: src/work-gate.ts. B4: no two rows are worked on the same file at once`;
export const B4_PR = (held: number) => `overlaps #${held}, which already touches: src/work-gate.ts. B4: no two open pull requests touch the same file`;

/**
 * `count` ready rows (#1001, #1002, ...) shelved behind row `held`.
 * @param held the number of the claimed row they wait behind
 * @param count how many rows are shelved
 * @param first the number of the first row; the rest count up from it
 */
export const behind = (held: number, count: number, first = 1001): Shelved[] => Array.from({ length: count }, (_, i) => ({ number: first + i, reason: B4_ROW(held) }));

/** The holder table of the fixture: rows 100 and 200 are held by `worker-a` and `worker-b`, pull request 300 by `worker-a` and stands for row 100. */
const HOLDERS: Record<number, Held> = { 100: { holder: "worker-a", row: 100 }, 200: { holder: "worker-b", row: 200 }, 300: { holder: "worker-a", row: 100 } };
export const resolve = (ref: Ref): Held | null => HOLDERS[ref.number] ?? null;

export const KEYED = "a11ign/agent-org";
const sessionOf = (item: { session?: string }) => item.session ?? null;
const closesOf = (pr: { closes?: number[] }) => pr.closes ?? [];
export const keyedResolver = (open: { rows?: object[]; prs?: object[]; trackers?: Record<string, object[]> }) =>
  resolverOf({ rows: (open.rows ?? []) as any, prs: (open.prs ?? []) as any, trackers: open.trackers as any, sessionOf, closesOf });

export function inScratch(body: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "blocking-impact-"));
  try { body(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

export const STEP = 5;
/**
 * Ticks every `STEP` minutes over the range, returning every order. A gap past `MAX_TICK_GAP_MS` would end the episode.
 * @param dir the scratch directory the record is kept in
 * @param range the minutes to tick over
 * @param range.from the first minute
 * @param range.to the last minute, included
 * @param range.count how many rows are shelved at each tick
 * @param seen the comments and log lines written so far, collected in place
 * @param seen.comments the row comments written, each with its row and body
 * @param seen.log the log lines printed
 */
export function tickThrough(dir: string, { from, to, count }: { from: number; to: number; count: number }, seen: { comments: [number, string][]; log: string[] }) {
  const orders = [];
  for (let minute = from; minute <= to; minute += STEP) orders.push(...tickAt({ dir, minute, count, seen }));
  return orders;
}

/**
 * A tick over `behind(100, count)` at minute `minute`, with every effect recorded.
 * @param given the scratch directory, the minute of the tick, how many rows are shelved, and the comments and log lines written so far
 * @param given.dir the scratch directory the record is kept in
 * @param given.minute the minute of the tick, from `T0`
 * @param given.count how many rows are shelved
 * @param given.seen the comments and log lines written so far, collected in place
 * @param given.seen.comments the row comments written, each with its row and body
 * @param given.seen.log the log lines printed
 */
export function tickAt({ dir, minute, count, seen }: { dir: string; minute: number; count: number; seen: { comments: [number, string][]; log: string[] } }) {
  return blockingImpactTick({ blocked: behind(100, count), resolve, stateDir: dir, now: T0 + minute * MINUTE,
    comment: (row, body) => { seen.comments.push([row, body]); }, log: (line) => seen.log.push(line) });
}

/**
 * The product-manager order after an hour of ticks every 5 minutes.
 * @param dir the scratch directory the record is kept in
 * @param open the board the resolver reads
 * @param open.rows the claimed rows
 * @param open.prs the open pull requests
 */
export function escalationAnHourLater(dir: string, open: { rows?: object[]; prs?: object[] }) {
  const orders = [];
  for (let minute = 0; minute <= 60; minute += 5) {
    orders.push(...blockingImpactTick({ blocked: behind(100, 5), resolve: keyedResolver(open), stateDir: dir, now: T0 + minute * MINUTE, comment: () => {}, log: () => {} }));
  }
  return orders.find((o) => o.session === "product-manager");
}

/** The parsed failure ledger under `dir`. */
export function ledgerOf(dir: string) {
  return parseFailureLedger(readFileSync(join(dir, FAILURE_LEDGER_FILE), "utf8"));
}
