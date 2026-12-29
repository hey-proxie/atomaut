/**
 * The hold on purpose (HEY-561): a pull request that must not merge until something in words has happened, held by the run that opened it (`pr:open --hold`) or by the owner (`hold_pr`), and ended by the owner's release alone, or by the pull request
 * merging or closing. It is one more reason on the record of `merge-holds.json`. A run asks through `held-pulls.jsonl` in its ticket folder, which the sweep takes into the record here; once it is there, losing the file does not end it.
 *
 * NO REVIEWER STARTS BY ITSELF while it stands ({@link isReviewHeld}), which reads the file as well as the record, so none starts in the seconds before the sweep has taken the line in.
 *
 * @module
 */
import { attempt } from "../../lib/attempt.ts";
import { openPulls, pullsOf } from "../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { appendHeldPull, readHeldPulls } from "../pull-opening/held-pulls.ts";
import { readOpenedRecord } from "../pull-reading/opened-record.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import type { Holds } from "./decide.types.ts";
import type { AskedHold, EndedPurpose } from "./on-purpose.types.ts";
import { amendHolds, recordedHolds } from "./store.ts";

/** Whether the pull requests of the run `entry` may be held: it is not over, or it is over with a pull request still open. */
const canHoldPulls = (entry: Entry): boolean => entry.phase !== "finished" || openPulls(entry).length > 0;

/** Whether the run `entry` has seen the pull request at `url` merged or closed, so a line that holds it says nothing any more. */
const isOver = (entry: Entry, url: string): boolean => ["merged", "closed"].includes(entry.pullStates?.[url] ?? "");

/**
 * Take into the record of held pull requests what the runs of the board asked to have held and the record does not have yet. A record that cannot be read is left, and a run's file that cannot be read is said: the holds on record stand.
 * @param context the board's pool context
 */
export function takeInHeldPulls(context: PoolContext): void {
  const held = recordedHolds(context.settings.stateDir);
  if (held === null) return;
  const added = context.store.get().entries.filter(canHoldPulls).flatMap((entry) => newHoldsOf(context, entry, held));
  if (added.length === 0) return;
  const now = context.now();
  const written = attempt(() => amendHolds(context.settings.stateDir, (holds) => Object.assign({}, holds, ...added.map((asked) => withPurpose(holds, asked, now)))));
  if (!written.ok) return log(`the holds the runs asked for could not be written to the record, and are taken in on a later pass: ${messageOf(written.error)}`);
  for (const { key, line } of added) log(`${key}: ${line.url} is held on purpose: ${line.reason}`);
}

/** The holds the run `entry` asked for that the record `held` has not taken in, by the file of the run on the board of `context`. */
function newHoldsOf(context: PoolContext, entry: Entry, held: Holds): AskedHold[] {
  const { key } = entry.ticket;
  const { pulls, problem } = readHeldPulls(ticketDirectory(context.settings, key));
  if (problem !== null) log(`${key}: ${problem}, so the holds on record stand`);
  return pulls.values().filter((line) => line.held && !isOver(entry, line.url) && isNewer(line.at, held[line.url]?.onPurpose?.at)).map((line) => ({ key, line })).toArray();
}

/** Whether a line written at `at` is later than the hold on record, of `known`, if there is one. PURE. */
const isNewer = (at: string, known: string | undefined): boolean => known === undefined || at > known;

/**
 * The record the pull request of `asked` has in `holds` with the hold on purpose its line asks for, of its ticket: on the record it has, or on a new one from `now`, which the sweep is to place. PURE.
 * @param holds the record of held pull requests
 * @param asked the ticket and the line
 * @param now the time of the pass
 */
export function withPurpose(holds: Holds, asked: AskedHold, now: number): Holds {
  const { key, line } = asked;
  const { url, reason, who, at } = line;
  const known = holds[url] ?? { key, since: now, refused: true as const, forPerson: true as const };
  return { [url]: { ...known, onPurpose: { reason, who, at } } };
}

/**
 * Say in the run's file that the hold on purpose of `url` is over, so the sweep does not take the run's line in again. A file that cannot be written is said: the sweep then places the hold once more, which is the safe side.
 * @param context the board's pool context
 * @param ended the ticket and the pull request
 * @param ended.key the ticket's key
 * @param ended.url the pull request's address
 */
export function recordPurposeEnded(context: PoolContext, { key, url }: EndedPurpose): void {
  const directory = ticketDirectory(context.settings, key);
  if (readHeldPulls(directory).pulls.get(url)?.held !== true) return;
  const written = attempt(() => appendHeldPull(directory, { url, held: false, reason: "merged or closed", who: null, at: new Date(context.now()).toISOString() }));
  if (!written.ok) log(`${key}: the end of the hold on ${url} could not be written: ${messageOf(written.error)}`);
}

/**
 * Whether no reviewer is to start by itself for the pull request at `url`: the board holds it on purpose, its run's file says so, or that file cannot be read.
 * @param context the board's pool context
 * @param url the pull request's address
 */
export function isReviewHeld(context: PoolContext, url: string): boolean {
  if (recordedHolds(context.settings.stateDir)?.[url]?.onPurpose !== undefined) return true;
  return context.store.get().entries.filter(canHoldPulls).some((entry) => saysHeld(context, entry, url));
}

/** Whether the file of the run `entry`, on the board of `context`, holds `url`, or cannot be read while the pull request is the run's. */
function saysHeld(context: PoolContext, entry: Entry, url: string): boolean {
  const directory = ticketDirectory(context.settings, entry.ticket.key);
  const { pulls, problem } = readHeldPulls(directory);
  if (pulls.get(url)?.held === true) return !isOver(entry, url);
  return problem !== null && !pulls.has(url) && [...pullsOf(entry), ...readOpenedRecord(directory).pulls].some((pull) => pull.url === url);
}
