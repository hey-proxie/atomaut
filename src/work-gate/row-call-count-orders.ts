// @ts-check
/**
 * Nothing here may read an imported binding at load time: `work-gate.ts` imports this file back, and that cycle is safe only while nothing does.
 * `work-gate.ts` re-exports every name this file exports that it exported before.
 */
import { labelsOf, PARKED_LABEL } from "./vocabulary.ts";
import { holderWaitingOn } from "./causes/rows-blocker-cleared.ts";
import { defaultRun, repoNow } from "./reads/read-memo-and-exit.ts";
import { rows } from "../plugins/rows.ts";
import { claimRecordOf } from "../claims/claim-record.ts";
import { holdersOf, HOLD_PREFIX } from "../pulls/pr-hold-state.ts";
import { notBeforeDate, notBeforeIso, fleetHoldUntil, todayIso, ANSWER_PREFIX } from "../holds/waiting-condition.ts";
import { SESSION_PREFIX, BLOCKED_LABEL, NEEDS_CHAIRMAN_LABEL } from "../project/project-vocabulary.ts";
import { subjectMention } from "../review/review-attribution.ts";
import { transcriptFiles, claudeTurns } from "../accounts/token-audit.ts";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ROW_CALL_COUNT_ASSESSED_MARKER, rowCallCountAssessedCalls, formatRowCallCountAssessment } from "./row-call-count-assessment.ts";
export { ROW_CALL_COUNT_ASSESSED_MARKER, rowCallCountAssessedCalls, formatRowCallCountAssessment };

/**
 * #2691: A CLAIMED ROW'S SESSION PAST THIS MANY CALLS on its OWN live transcript is a split CANDIDATE for
 * `product-manager`'s judgement, never an automatic split. The chairman's token-efficiency reading (#928,
 * 2026-09-27) measured p90 147 calls/session against a filing target of about 60.
 */
export const ROW_CALL_COUNT_SPLIT_THRESHOLD = 100;

/**
 * WHEN THE ROW'S LAST DECLARED WAIT WAS LIFTED, in epoch ms: `0` for none found (nothing to take off the claim's window), `null`
 * when the read was refused -- never `0`, which would read as "never waited" and charge the wait's calls to the row.
 *
 * Two sources, the latest wins: an `unlabeled` event for a wait label (`issues/{n}/events`, the cheaper subset of the timeline
 * `readEvidenceLabelledAt` also reads), and a `Not-before:` or `Fleet-hold-until:` that has now passed, whose own instant is the
 * clearing -- `rowDeclaresWait` reads both as a wait, so both must be datable or an expired hold keeps charging the hold's calls. A cleared
 * `blockedBy` edge is NOT dated: the events carry no close of the blocker, so that wait reads as `0`, today's behaviour.
 * @param row the row, with its number and body
 * @param run runs a `gh` call and returns its output
 */
export function readWaitClearedAt(row: any, run: (commandArguments: string[]) => string = defaultRun): number | null {
  try {
    return latestWaitClearedAt(row, run);
  } catch (error) {
    console.error(`row-call-count-signal: could not read when #${row?.number}'s wait was lifted (${Error.isError(error) ? error.message : error}); counting from the claim`);
    return null;
  }
}

function latestWaitClearedAt(row: Parameters<typeof readWaitClearedAt>[0], run: (commandArguments: string[]) => string): number {
  const lifted = rows().unlabeledEventsOf({ repo: repoNow(), number: Number(row.number), run })
    .filter((e) => isWaitLabel(String(e.name))).map((e) => Date.parse(e.at));
  const declared = notBeforeDate(row?.body);
  const held = fleetHoldUntil(row?.body);
  const passed = [declared === null ? NaN : Date.parse(notBeforeIso(declared)), held === null ? NaN : Date.parse(held)];
  return Math.max(0, ...lifted.filter(Number.isFinite), ...passed.filter(Number.isFinite));
}

/**
 * Whether `name` is a label that declares a wait -- the label half of `rowDeclaresWait`, for reading when one was lifted.
 * @param name the label name to test
 * @returns whether the label declares a wait
 */
function isWaitLabel(name: string): boolean {
  return [NEEDS_CHAIRMAN_LABEL, PARKED_LABEL, BLOCKED_LABEL].includes(name) || name.startsWith(HOLD_PREFIX) || name.startsWith(ANSWER_PREFIX);
}

/** The default `waitClearedAt`: no clearing known, so the window starts at the claim -- the behaviour before #3384. */
const notRead = () => 0;

/**
 * Every open row whose claimed session has passed `threshold` CALLS made WHILE HOLDING THAT ROW -- from
 * its own claim record's `createdAt` up to whichever comes first, now or the same session's NEXT claim,
 * never the claiming session's whole lifetime (#2710). A spawned engineer's transcript IS its one row's
 * work, so an unbounded, single-claim window changes nothing for it; a STANDING seat (`ceo`, `orchestrator`,
 * `product-manager`) holds several rows in sequence or at once, and its lifetime total kept climbing
 * regardless of which row it named -- the defect that reported the SAME figure on two different rows
 * `orchestrator` held at once.
 *
 * A ROW THAT DECLARES A WAIT IS LEFT OUT, AND A CLEARED WAIT IS NOT CHARGED (#3384). `rowDeclaresWait` names the row
 * that is only waiting; for one whose wait has been lifted the window starts at the lifting, so the calls a standing seat made
 * elsewhere while the row waited are not the row's. It is still the SAME session's next claim that ends a window, so the
 * anchors of waiting rows stay in the list for `windowEnd`.
 *
 * A SIGNAL, NOT A SPLIT (#2691): whether and how to split stays `product-manager`'s judgement, so this
 * reports the count and stops there. A row at or under the threshold is left out entirely -- this names
 * split CANDIDATES, not every claimed row.
 *
 * @param openRows the list
 * @param turns every live turn, any session
 * @param [options] the comments on every claimed row and the readings the windows use
 * @param [options.claimedComments] the comments on every claimed row (`readClaimedRowComments`'s
 *   own shape, `{ number, comments }[]`), read once by the caller and reused rather than re-fetched here
 * @param options.threshold the calls past which a row is a split candidate
 * @param options.now the time the windows are read at, in epoch ms
 * @param options.waitClearedAt the clearing time of a row's last wait, or null when it is not read. `waitClearedAt` is `readWaitClearedAt` -- passed by the gate's tick, and NOT the default: a default that reached `gh` would
 *   make every caller's test a live read of this tracker's issues (#3384), so the default counts from the claim.
 * @returns most calls first
 */
export function rowCallCountSignals(openRows: any[], turns: import("../accounts/token-audit.ts").Turn[], { claimedComments = [], threshold = ROW_CALL_COUNT_SPLIT_THRESHOLD, now = Date.now(), waitClearedAt = notRead }: { claimedComments?: any[] | null; threshold?: number; now?: number; waitClearedAt?: (row: any) => number | null; } = {}): { row: number; session: string; calls: number; }[] {
  const byRow = new Map((claimedComments ?? []).map((r) => [Number(r?.number), r?.comments ?? []]));
  const anchors = claimedRowAnchors(openRows, byRow);
  const signals = [];
  for (const anchor of anchors) {
    const signal = signalOfAnchor(anchor, { anchors, byRow, turns, now, threshold, waitClearedAt });
    if (signal !== null) signals.push(signal);
  }
  return signals.sort((a, b) => b.calls - a.calls);
}

type ClaimAnchor = ReturnType<typeof claimedRowAnchors>[number];

type SignalContext = { anchors: ClaimAnchor[]; byRow: Parameters<typeof claimedRowAnchors>[1]; turns: import("../accounts/token-audit.ts").Turn[]; now: number; threshold: number; waitClearedAt: NonNullable<NonNullable<Parameters<typeof rowCallCountSignals>[2]>["waitClearedAt"]>; };

function signalOfAnchor(anchor: ClaimAnchor, { anchors, byRow, turns, now, threshold, waitClearedAt }: SignalContext): { row: number; session: string; calls: number; } | null {
  if (rowDeclaresWait(anchor.record, now)) return null;
  const end = windowEnd(anchor, anchors);
  const count = (since: number) => turns.filter((t) => t.session === anchor.session && t.at >= since && t.at < end).length;
  const calls = callsAfterWait(anchor, { count, threshold, waitClearedAt });
  if (calls <= threshold) return null;
  const assessedAt = rowCallCountAssessedCalls(byRow.get(anchor.row) ?? []);
  if (assessedAt !== null && calls < 2 * assessedAt) return null;
  return { row: anchor.row, session: anchor.session, calls };
}

/**
 * `anchor`'s calls from the later of its claim and the clearing of its last wait. The clearing is read ONLY for a row already
 * over the threshold from the claim (the read is one `gh` call, so it is never paid per tick for a row that cannot signal), and
 * a refused read keeps the whole window, which is the behaviour before #3384.
 *
 * @param anchor the claim whose calls are counted
 * @param anchor.row the number of the claimed row
 * @param anchor.at the time of the claim, in epoch ms
 * @param anchor.record the open row the claim is on
 * @param options the counting functions and the threshold
 * @param options.count counts a session's calls made from a time on
 * @param options.threshold the calls past which a row is a split candidate
 * @param options.waitClearedAt the clearing time of a row's last wait, or null when it is not read
 */
function callsAfterWait(anchor: { row: number; at: number; record: any; }, { count, threshold, waitClearedAt }: { count: (since: number) => number; threshold: number; waitClearedAt: (row: any) => number | null; }) {
  const fromClaim = count(anchor.at);
  if (fromClaim <= threshold) return fromClaim;
  const cleared = waitClearedAt(anchor.record);
  return cleared === null || cleared <= anchor.at ? fromClaim : count(cleared);
}

/**
 * Whether a CLAIMED row declares a wait, and so is not a candidate for a split: its calls are the session's other work, not
 * the row's (#3384; #2905's one open item was a word from the chairman and cost three audits).
 *
 * `holderWaitingOn` IS THE PREDICATE, NOT A SIXTH LIST: it is what `blockerClearedOrders` asks of the same population -- a CLAIMED
 * row -- and reads `blockedBy`, `Not-before:`, `Fleet-hold-until:`, `answer:<session>`, `needs:chairman` and `parked`. It does not
 * read `blocked` or a `hold:` label, so those two are added here. `readPromotableRows`' filter could not be reused whole: it is
 * inline in that reader, and its `NOT_STARTABLE` carries `in-progress`, which every row asked about here has.
 * @param row the row, with its body and labels
 * @param now the time the wait is read at, in epoch ms
 */
export function rowDeclaresWait(row: any, now: number) {
  const labels = labelsOf(row);
  return holderWaitingOn(row, todayIso(new Date(now)), now) || labels.includes(BLOCKED_LABEL) || holdersOf(labels).length > 0;
}

/**
 * When `anchor`'s window closes: `Infinity`, unless the SAME session claims ANOTHER open row later, in
 * which case that later claim ends this one's window. #2710's second half -- a standing seat holding row A
 * and then claiming row B while still holding A must not keep charging A for calls made after B was
 * claimed, or A and B never stop reporting overlapping totals for the same later work.
 * @param anchor the claim whose window is closed
 * @param anchor.session the session that holds the claim
 * @param anchor.at the time of the claim, in epoch ms
 * @param anchors every claim of every open row
 */
function windowEnd(anchor: { session: string; at: number; }, anchors: { session: string; at: number; }[]) {
  const laterOwnClaims = anchors.filter((a) => a.session === anchor.session && a.at > anchor.at).map((a) => a.at);
  return laterOwnClaims.length > 0 ? Math.min(...laterOwnClaims) : Infinity;
}

/**
 * The `{ row, session, at }` a claim record gives for every open row that carries one -- the raw material
 * `rowCallCountSignals` windows against, pulled out so that arithmetic has something to read rather than
 * re-deriving it inline. A row with no session label, or whose newest claim-record comment cannot be read
 * (none posted, or the newest one is a release) contributes nothing -- a window with nothing to anchor it
 * is never guessed at, `claimedRowSession`'s own rule for an ambiguous label count applied one step further.
 * @param openRows the open rows, each with its labels and number
 * @param byRow the comments of each claimed row, keyed by its number
 */
function claimedRowAnchors(openRows: any[], byRow: Map<number, any[]>): { row: number; session: string; at: number; record: any; }[] {
  const anchors = [];
  for (const row of openRows) {
    const anchor = claimAnchorOf(row, byRow);
    if (anchor !== null) anchors.push(anchor);
  }
  return anchors;
}

function claimAnchorOf(row: Parameters<typeof claimedRowAnchors>[0][number], byRow: Parameters<typeof claimedRowAnchors>[1]): ClaimAnchor | null {
  const session = claimedRowSession(row);
  if (session === null) return null;
  const record = claimRecordOf(byRow.get(Number(row.number)) ?? []);
  if (record === null) return null;
  return { row: Number(row.number), session, at: record.at, record: row };
}

/**
 * The session a still-open row is claimed by, from its own single `session:` label -- `null` for zero or
 * more than one, `readClaims`'s own refusal for the same reason: a row carrying an unexpected count is not
 * guessed at.
 *
 * @param row the open row, with its labels
 */
export function claimedRowSession(row: any) {
  const sessions = labelsOf(row).filter((n: string) => n.startsWith(SESSION_PREFIX));
  return sessions.length === 1 ? sessions[0].slice(SESSION_PREFIX.length) : null;
}


/**
 * ONE ORDER NAMING EVERY ROW PAST THE THRESHOLD -- `pipelineCodeownerReviewOrders`'s shape and for its
 * reason: the set is what makes the cause self-clearing, keyed on WHICH rows are still over it, so a row
 * that splits or closes leaves it out of the next key.
 *
 * THE KEY NAMES THE SET, NOT THE COUNT (#2721). A claimed session's call count rises on nearly every one of
 * its own turns, so keying on the counts (as this did before #2721) minted a new `causeKey` on almost every
 * tick even though the SET of rows over threshold had not changed -- `product-manager` re-derived an
 * identical "not split" verdict from scratch, repeatedly, on the same unchanged row. The call counts still
 * reach the reader, in `prompt`; only the dedup key drops them.
 * @param signals the rows past the threshold, each with its call count
 */
export function rowCallCountOrders(signals: { row: number; session: string; calls: number; }[] = []): { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; }[] {
  if (signals.length === 0) return [];
  const key = signals.map((s) => s.row).sort((a, b) => a - b).join(",");
  return [rowCallCountOrder(signals, key)];
}

function rowCallCountOrder(signals: { row: number; session: string; calls: number; }[], key: string): ReturnType<typeof rowCallCountOrders>[number] {
  return {
    session: "product-manager",
    cause: "row-call-count-signal",
    subject: "row-call-count-signal",
    discriminator: key,
    prompt: rowCallCountPrompt(signals),
    causeKey: `product-manager/row-call-count-signal/${key}`,
  };
}

function rowCallCountPrompt(signals: { row: number; session: string; calls: number; }[]): string {
  const named = signals.map((s) => `${subjectMention({ number: s.row })} (${s.session}, ${s.calls} calls)`).join(", ");
  return `${signals.length} claimed row(s) have passed ${ROW_CALL_COUNT_SPLIT_THRESHOLD} calls on their `
    + `own session's live transcript, per the chairman's token-efficiency reading (#928, #2691): ${named}.\n`
    + "This is a signal, not an automatic split -- the work may genuinely be one unit. Read each row and "
    + "decide whether to split it; a row that is one unit says so in its own body rather than being split "
    + "to hit a number.";
}

/**
 * How long a transcript may go unwritten and still be read as a LIVE session's (a11ign/a11ign#3566). The gate read all of `~/.claude/projects`
 * on every tick -- 3.2 GB, 29 s of CPU and most of the tick's 2.7 GB peak, measured -- and 91% of those bytes were in files nothing had written to
 * for a day. A file's newest turn cannot be later than its mtime, so a file older than the horizon holds no turn the horizon could count, and a
 * file touched within it is still read WHOLE. What the horizon can drop is a row whose session has been silent for more than a day: the gate
 * releases a claim that stops moving after about four hours (#2470), so that row is not live, and its count would only have been a stale one.
 */
export const LIVE_TRANSCRIPT_HORIZON_MS = 24 * 60 * 60 * 1000;

/**
 * Every turn across every live `claude` transcript under `root` -- the SAME read `token-audit.ts`'s own
 * CLI and `split-baseline.mjs` make, reused rather than duplicated. `[]` for a missing root or an
 * unreadable file: a session whose transcript cannot be read contributes no call to any row's count, which
 * under-reports rather than guesses -- `claudeTurns`'s own rule (a partial line is skipped, not fatal)
 * applied one level up. A file not written within `horizonMs` of `now` is not read at all (`LIVE_TRANSCRIPT_HORIZON_MS`).
 * @param [root]
 * @param [options]
 * @param options.now A file not written within `horizonMs` of `now` is not read at all (`LIVE_TRANSCRIPT_HORIZON_MS`).
 * @param options.horizonMs A file not written within `horizonMs` of `now` is not read at all (`LIVE_TRANSCRIPT_HORIZON_MS`).
 */
export function liveClaudeTurns(root: string = join(process.env.HOME ?? "", ".claude", "projects"), options: { now?: number; horizonMs?: number; } = {}) {
  const { now = Date.now(), horizonMs = LIVE_TRANSCRIPT_HORIZON_MS } = options;
  const turns: ReturnType<typeof claudeTurns> = [];
  transcriptFiles(root).forEach((file) => {
    try {
      if (statSync(file).mtimeMs < now - horizonMs) return;
      turns.push(...claudeTurns(readFileSync(file, "utf8")));
    } catch {
      // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
      // unreadable: this row's count under-reports, never guessed at
    }
  });
  return turns;
}
