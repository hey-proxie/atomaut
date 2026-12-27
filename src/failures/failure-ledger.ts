// @ts-check
/**
 * It imports no org-health or work-gate name, so a recorder in any module can call it.
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { FailureEntry, FailureRef, LedgerIo, RecordFailureOptions, RecordFailuresOptions, RecordResult } from "./failure-ledger.types.ts";

/** The log's file name, beside `wake-deferral-log`. */
export const FAILURE_LEDGER_FILE = "failure-ledger";

/**
 * The event kinds of the epic's move 1. `pr-red`, `worker-excluded` and `chairman-correction` are seeded keys only: their recorders are later rows.
 * `chairman-correction` is written by NO recorder yet and `prompt-session.ts` refuses it as a `Class:` token: it needs a caller authenticated by something the agent accounts cannot write (#4452).
 */
/**
 * The keys are event kinds, not the ids of `.agent-org/failure-classes.json`'s row-defect classes.
 */
export const FAILURE_KINDS = Object.freeze(["main-red", "pr-red", "owner-unresolved", "worker-excluded", "hand-reroute", "chairman-correction"]);

/** What `prompt:session` records (#4452): an order from a caller it could not identify (the PROXY for the chairman), and an order that carried no `Class:` token. Not seeded in the index: the daily pass groups them. */
export const UNIDENTIFIED_CALLER_KIND = "unidentified-caller-order";
export const UNCLASSIFIED_KIND = "unclassified";

/**
 * What `messaging/ledger/audit.ts` records (#4746): an announcement that asked the chairman something, or an ask with no row or record. Not seeded in `FAILURE_KINDS` or the index,
 * whose test pins the six first-move kinds: `repeatsIn` and the daily pass read any key, and each entry's ref names the message and which half failed.
 */
export const MESSAGING_AUDIENCE_MISUSE_KIND = "messaging-audience-misuse";

/**
 * The event kind for ONE REFUSED CLAIM: `<kind>\t<ts, ms>\t<ref>` with the REASON as the ref, one line of it, so that a storm is a count of lines and "the most frequent reason" is a
 * group by ref. Not seeded in `FAILURE_KINDS`, for the reason `MESSAGING_AUDIENCE_MISUSE_KIND` gives: `repeatsIn` and the daily pass read any key. Written by `row-claim.ts`'s
 * `recordClaimRefusal` (agent-org#972) and read by `org-health.ts`'s `readClaimRefusals` (agent-org#889): it lives here so both can name it without the other.
 */
export const CLAIM_REFUSED_KIND = "claim-refused";

/**
 * The event kind for ONE REFUSAL THAT IS THE CLAIM GUARD WORKING (agent-org#1262, a11ign/a11ign#5282): the worktree cap, a B4 overlap, a tree or branch that already exists, and a
 * rate-limited read (one outage, not N repeats). Same line shape as `CLAIM_REFUSED_KIND`, so `readClaimRefusals` reads both and signal 26 still counts every refusal. It is no class
 * and no repeat: `class-repeat.ts` leaves it out of `groupByClass`, for the reason `UNCLASSIFIED_KIND` is left out.
 */
export const CLAIM_GUARD_HELD_KIND = "claim-guard-held";

/**
 * The event kind for ONE SWEEP OVERRUN THAT THE GUARD RELEASED: a sweep past its window whose lock `holdingAt` let go (agent-org#1314). The overrun comment on the row is the
 * record; this line counts it. It is no class and no repeat: `class-repeat.ts` leaves it out of `groupByClass`, like `CLAIM_GUARD_HELD_KIND`. The `sweep-overrun` kind is
 * kept for the refusal that follows an overrun (a claim refused on the swept Region), which is the failure.
 */
export const SWEEP_WINDOW_RELEASED_KIND = "sweep-window-released";

/**
 * The event kind of ONE SPEC-LINT REFUSAL, one line per finding: `<kind>\t<ts ms>\t#<row> <field> <rule>` (agent-org#1017), so a count of lines is a count of
 * refused findings. Not seeded in `FAILURE_KINDS`, for the reason `CLAIM_REFUSED_KIND` gives. Written by `row-file.ts`'s `recordSpecLintRefusals` and read by the
 * retro's "Rows refused by the spec lint (24h)" line (`org-retro.ts`): it lives here so both can name it without the other.
 */
export const SPEC_LINT_REFUSED_KIND = "spec-lint-refused";

const reportToStderr = (line: string) => process.stderr.write(`${line}\n`);
const firstLine = (cause: unknown): string => String((cause as Error)?.message ?? cause).split("\n", 1)[0].slice(0, 160);
const lineOf = ({ classKey, at, ref }: FailureEntry): string => `${classKey}\t${at}\t${ref}\n`;

/**
 * Record what one tick saw. AN EVENT ALREADY IN THE LOG (same key, same ref) IS NOT WRITTEN AGAIN: a red `main` is seen by every tick until it is fixed, and one standing event
 * is one line, so running a tick twice appends nothing twice. Never throws.
 * @param opts the log's path, the events of this tick, its time, and the file and reporting seams
 * @param opts.logPath the ledger's file
 * @param opts.events the events this tick saw
 * @param opts.now the tick's time, for an event with no time of its own
 * @param opts.append appends the lines
 * @param opts.read reads the ledger
 * @param opts.report receives the lines for what is not recorded
 */
export function recordFailures({ logPath, events, now, append = appendFileSync, read = (path) => readFileSync(path, "utf8"), report = reportToStderr }: RecordFailuresOptions): RecordResult {
  let result: RecordResult = { appended: 0, skipped: 0, refused: null };
  if (events.length === 0) return result;
  const logged = loggedPairs(logPath, { read, report });
  for (const { classKey, ref, at = now } of events) {
    if (addIfUnlogged(logged, classKey, ref)) result = sumRecords(result, recordFailure({ logPath, classKey, ref, now: at, append, report }));
    else result.skipped += 1;
  }
  return result;
}

function addIfUnlogged(logged: Set<string>, classKey: string, ref: string): boolean {
  const pair = `${classKey}\t${ref}`;
  if (logged.has(pair)) return false;
  logged.add(pair);
  return true;
}

function sumRecords(total: RecordResult, one: RecordResult): RecordResult {
  return { appended: total.appended + one.appended, skipped: total.skipped, refused: total.refused ?? one.refused };
}

/**
 * What is already logged, as `classKey\tref` pairs; a log that cannot be read is REPORTED and read as empty, so the events are still written (a duplicate is harmless to `repeatsIn`, a lost event is not).
 * @param logPath the ledger's file
 * @param opts the reader and the reporter
 * @param opts.read reads the ledger's text
 * @param opts.report receives the line for a log that cannot be read
 */
function loggedPairs(logPath: string, { read, report }: Required<Pick<LedgerIo, "read" | "report">>): Set<string> {
  try {
    return new Set(parseFailureLedger(read(logPath), logPath).map(({ classKey, ref }) => `${classKey}\t${ref}`));
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") report(`failure-ledger: could not read ${logPath} to skip what is logged (${firstLine(error)}); recording without that check`);
    return new Set();
  }
}

/**
 * The log's lines. A line that does not parse THROWS, as `parseDeferralLog` does: an event read wrong is a repeat drawn wrong, and a skipped line would be an event that never happened.
 * @param text the ledger's text
 * @param source the file, for the message
 */
export function parseFailureLedger(text: string, source: string = FAILURE_LEDGER_FILE): FailureEntry[] {
  return text.split("\n").filter((line) => line.trim() !== "").map((line) => {
    const [classKey, at, ref, ...extra] = line.split("\t");
    const isMalformedEntry = !classKey || !/^\d+$/.test(at ?? "") || !ref || extra.length > 0;
    if (isMalformedEntry) {
      throw new Error(String.raw`${source} has a line that is not "<classKey>\t<ts ms>\t<ref>": ${line.slice(0, 120)}`);
    }
    return { classKey, at: Number(at), ref };
  });
}

/**
 * Append ONE event. Never throws: an unwritable path comes back as `refused` and goes to `report`, so the tick that called it goes on.
 * @param opts the event and where it is written
 * @param opts.logPath the ledger's file
 * @param opts.classKey the event's kind
 * @param opts.ref the event's ref
 * @param opts.now the event's time, in epoch milliseconds
 * @param opts.append appends the line
 * @param opts.report receives the line for an event that is not recorded
 */
export function recordFailure({ logPath, classKey, ref, now, append = appendFileSync, report = reportToStderr }: RecordFailureOptions): RecordResult {
  const refused = unwritable({ classKey, ref }) ?? appendRefusal(logPath, lineOf({ classKey, at: now, ref }), append);
  if (refused !== null) report(`failure-ledger: NOT RECORDED ${classKey} ${ref}: ${refused}`);
  return { appended: refused === null ? 1 : 0, skipped: 0, refused };
}

/**
 * @param logPath the ledger's file, whose folder is made first
 * @param text the line to append
 * @param append appends the line
 * @returns the reason the append was refused, or null
 */
function appendRefusal(logPath: string, text: string, append: typeof appendFileSync): string | null {
  try {
    appendMakingFolder(logPath, text, append);
    return null;
  } catch (error) {
    return firstLine(error);
  }
}

function appendMakingFolder(logPath: string, text: string, append: typeof appendFileSync): void {
  mkdirSync(dirname(logPath), { recursive: true });
  append(logPath, text);
}

/**
 * A key or ref that is empty or carries a tab or newline would write a line `parseFailureLedger` throws on, for every later reader.
 * @param event the event being written
 * @param event.classKey the event's kind
 * @param event.ref the event's ref
 * @returns the reason, or null
 */
function unwritable({ classKey, ref }: FailureRef): string | null {
  return [classKey, ref].every((field) => field !== "" && !/[\t\r\n]/.test(field)) ? null : `a failure-ledger field must be non-empty and free of tabs and newlines: ${JSON.stringify({ classKey, ref }).slice(0, 160)}`;
}
