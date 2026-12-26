import { waitingOn, todayIso, describeWaiting } from "../holds/waiting-condition.ts";
import { subjectMention } from "../review/review-attribution.ts";
import { START_CAUSES } from "../failures/cause-declaration.ts";
import { BLOCKED_LABEL, SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { DRAIN_MARKER, defaultRun, repositoryNow } from "./reads/read-memo-and-exit.ts";
import { labelsOf } from "./vocabulary.ts";
import { rows } from "../plugins/rows.ts";
import { personHoldVerdict } from "../pulls/pr-armed-state.ts";
import type { RunCommand, LogLine } from "../org-health/index.types.ts";
import type { ActionsPerformed, AgentListing, BlockedWait, DateWaitGroup, ReadyFlipAction, SessionWaitGroup, WaitingBreakdown, WithheldReport } from "./orders.types.ts";

/**
 * How many open rows COULD move, and what is stopping the rest -- derived from the rows THE TICK ALREADY
 * HAS, never asked for again.
 *
 * FREE, AND THAT IS #1938. This used to be `readOpenRowState`, a second `gh issue list --state open
 * --limit 500` asking for `number,body,blockedBy` -- a strict subset of the fields `readOpenRows` had
 * already fetched over the identical population, in the same process, earlier in the same tick. It was
 * conditional, so it was cheap, but the cheapest read is the one already in hand.
 *
 * `null` IN, `null` OUT, AND THAT IS THE POINT. A REFUSED read is not an empty tracker (#1286): the
 * caller passes the UN-COALESCED `readOpenRows` result, and a refusal stays `null` the whole way into
 * `stalledOrder`. Deriving this from `main`'s `readOpenRows ?? []` instead would read a `gh` outage as
 * a healthy silent org and silence the dead man's switch on exactly the tick it matters most.
 *
 * IT RETURNS THE BREAKDOWN AS WELL AS THE COUNT, and that is the whole of #1935: this has always called
 * `waitingOn` on every open row and then thrown the answer away, keeping only `.length`. The condition --
 * date or row, WHICH date, WHICH row -- was computed and discarded at the same expression, and `ceo` then
 * spent an hour hand-reading twenty rows to recover it.
 *
 * A row that is correctly waiting is not a stall, so it is left out of the reachable count: this switch must fire on rows that could move and are not moving.
 *
 * @param rows the un-coalesced `readOpenRows` result
 * @param [today] an ISO `YYYY-MM-DD`
 * @returns `null` when the
 *   read was refused -- never a zero count, which would read as "the tracker is empty"
 */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the gate hands the refused read as null (deadMansSwitch), and waiting-and-blocked-rows.test.ts pins that a missing read passed as undefined is refused too.
export function openRowState(rows: any[] | null | undefined, today: string = todayIso()): { reachable: number; waiting: ReturnType<typeof waitingBreakdown>; } | null {
  if (!Array.isArray(rows)) return null;
  return { reachable: rows.filter((r) => waitingOn(r, today) === null).length,
    waiting: waitingBreakdown(rows, today) };
}

/**
 * The reachable open rows that are IN MOTION: a claimed row (a `session:` label) whose session herdr's listing reads `working` (#4205).
 *
 * `openRowState` counts every row that declares no wait and reads no claim, so on 2026-10-08T19:05Z nine claimed rows, two of their workers started minutes before,
 * paged `ceo` as "could move and are not moving". A claimed row with a working session IS moving. The listing is the one the follow-ups' wave already read for
 * `closedClaimsWhenWorkerListed` (the claim-stall tick's own liveness read), handed in, so this makes no call.
 *
 * ONLY A READ `working` LEAVES A ROW OUT. A session that is idle, `blocked`, absent from the listing, or a listing that could not be read (omitted) leaves the row
 * counted: an unreadable liveness is not "working", and a stall under a dead claim must still page. A row that waits is not reachable and is not subtracted twice.
 * @param rows the un-coalesced `readOpenRows` result
 * @param agents herdr's listing, or omitted when herdr could not be asked
 * @param [today] an ISO `YYYY-MM-DD`
 */
export function workingClaims(rows: any[] | null, agents: AgentListing[] | undefined, today: string = todayIso()): any[] {
  if (!Array.isArray(rows) || !Array.isArray(agents)) return [];
  const working = new Set(agents.filter((a) => a.status === "working").map((a) => a.label));
  return rows.filter((r) => waitingOn(r, today) === null
    && labelsOf(r).some((n: string) => n.startsWith(SESSION_PREFIX) && working.has(n.slice(SESSION_PREFIX.length))));
}

/**
 * The open rows that ARE waiting, grouped by what they wait on.
 *
 * GROUPED BY DATE RATHER THAN LISTED PER ROW, because the aggregate is the fact nobody could see. Every
 * one of the four rows parked to 2026-09-23 on 2026-09-22 was individually correct and recorded its
 * reasoning on its own row; what no reader had was "the pool's promotable stock went to zero at 11:45Z
 * and four sessions idled for seven hours". A per-row list says it in twelve lines and buries the date
 * the org un-stalls by itself.
 *
 * DATES SORT LEXICALLY, which is why `Not-before:` is ISO-only, so `[0]` is the earliest with no
 * comparator and no `Date` parsing.
 *
 * A THIRD GROUP, AND IT NEEDED AN EXPLICIT BRANCH RATHER THAN AN `else` (#2005). The two-kind version
 * read `kind === "date"` and treated EVERYTHING ELSE as a row-blocker, so the moment `waitingOn` gained
 * a third kind it would have pushed `{ number, on: undefined }` and reported an answer-waiting row as
 * "blocked by " with nothing after it -- a wrong fact, in the one report built to stop `ceo` hand-reading
 * twenty rows. An `else` over a closed set of two is a correct expression that becomes a false one
 * silently; the set is now matched by name and the `date` branch is no longer the discriminator.
 *
 * ANSWERS ARE GROUPED BY SESSION for the same reason dates are grouped by date: "3 rows are waiting on
 * `ceo`" is the fact a reader acts on, and three separate lines naming `ceo` is that fact spelled so it
 * has to be re-derived.
 *
 * @param rows the open rows whose waits are grouped
 *  @param today an ISO `YYYY-MM-DD`
 */
export function waitingBreakdown(rows: any[], today: string = todayIso()): WaitingBreakdown {
  const groups = waitingGroupsOf(rows, today);
  const dates = groups.byDate.entries().toArray().toSorted(([a], [b]) => a.localeCompare(b))
    .map(([date, numbers]): DateWaitGroup => ({ date, numbers }));
  const answers = groups.bySession.entries().toArray().toSorted(([a], [b]) => a.localeCompare(b))
    .map(([session, numbers]): SessionWaitGroup => ({ session, numbers }));
  return { dates, blocked: groups.blocked, answers, total: dates.reduce((n, d) => n + d.numbers.length, 0) + groups.blocked.length
    + answers.reduce((n, a) => n + a.numbers.length, 0) };
}

function waitingGroupsOf(rows: Parameters<typeof waitingBreakdown>[0], today: string) {
  const byDate = new Map<string, number[]>();
  const bySession = new Map<string, number[]>();
  const blocked: BlockedWait[] = [];
  const readRows = rows ?? [];
  for (const row of readRows) {
    const waiting = waitingOn(row, today);
    if (waiting !== null) addWaitingRow({ row, waiting, byDate, bySession, blocked });
  }
  return { byDate, bySession, blocked };
}

function addWaitingRow({ row, waiting, byDate, bySession, blocked }: {
  row: Parameters<typeof waitingBreakdown>[0][number]; waiting: NonNullable<ReturnType<typeof waitingOn>>;
  byDate: Map<string, number[]>; bySession: Map<string, number[]>; blocked: BlockedWait[];
}): void {
  if (waiting.kind === "date") byDate.set(waiting.date, [...(byDate.get(waiting.date) ?? []), Number(row.number)]);
  else if (waiting.kind === "answer") bySession.set(waiting.session, [...(bySession.get(waiting.session) ?? []), Number(row.number)]);
  else blocked.push({ number: Number(row.number), on: waiting.numbers });
}

/**
 * At most this many row numbers are spelled out per group; the rest are counted.
 *
 * A PROMPT IS READ BY A SESSION WITH A CONTEXT BUDGET. Five hundred open rows could all be waiting, and a
 * paragraph naming every one of them is a page nobody finishes reading -- the same failure as a switch
 * that pages until it is ignored. The counts stay exact either way; only the enumeration is capped.
 */
const WAITING_ROWS_NAMED = 12;

/**
 * THE CAUSE THAT FIRES ON THE ABSENCE OF CAUSES -- a dead man's switch for the org.
 *
 * EVERY OTHER CAUSE FIRES ON A POSITIVE STATE: a draft exists, a row is unclaimed, a check is red. None
 * can fire on NOTHING HAPPENING, and nothing happening is the failure mode this org actually has. The
 * gate exits QUIET when no known cause matched, and that one exit covers two different worlds -- "there
 * is genuinely nothing to do" and "there is plenty to do and no cause can see it". Indistinguishable, so
 * the ABSENCE OF A SIGNAL was reported as health.
 *
 * MEASURED REPEATEDLY OVER 48 HOURS: a worker unable to capture for 4.9 days; #63's step 9 unstarted for
 * 18 hours with the publish blocked behind it; ten rows gated on a condition that had become true;
 * twenty-four rows waiting on a fleet healthy for two hours; a session stopped behind a menu. In every
 * case the gate was honestly QUIET, every session honestly idle, and the only thing that noticed was a
 * human reading a terminal. #928's own title records the shape from before this file existed: "main's
 * trunk-guard red for 27.8 hours unattended -- both sets of eyes were retired the same day."
 *
 * THE DISCRIMINATOR IS THE COUNT, so a stall of the same shape is one question and a tracker that moved
 * is a new one. As a JUDGMENT cause it holds for two hours rather than re-asking every twenty minutes:
 * the canonical write-up of this pattern is titled "A Dead-Man's Switch That Pages Once and Goes Quiet Is
 * Worse Than None", and the opposite failure is one that pages until nobody reads it.
 *
 * WHY `ceo` AND NOT `product-manager`: this is not a queue question. `product-manager` already answers
 * "is anything promotable" through `ready-queue-empty`, and has answered it correctly every time. This
 * asks "the org has open work and no way to reach any of it" -- a management question, and #912 deleted
 * the standing crons that made it somebody's job without replacing that half.
 *
 * WHAT IT NOW HANDS OVER, AND WHY THAT IS THE WHOLE ROW (#1935). Its prompt used to enumerate the things
 * that stop a row as "`blocked`, `fleet-gated`, `epic`, a lane, a claim" and never mention `Not-before:`
 * or `blockedBy` -- THE TWO FORMS THE 2026-09-19 CHAIRMAN DIRECTION MADE THE PREFERRED ONES over
 * `blocked`. So the one cause built to answer "the org has open work and no way to reach any of it"
 * could not name the most common modern reason a row is unreachable. Measured on the 2026-09-22T18:30Z
 * wake that found this: 12 of 20 open backlog rows carried one, four of them clearing the next day, and
 * `ceo` spent an hour hand-reading rows the gate had already read that same tick.
 *
 * THE DISCRIMINATOR STAYS THE REACHABLE COUNT, deliberately. A date clearing MOVES a row from waiting to
 * reachable, so the count changes, so the causeKey changes and the dedupe stops matching -- the existing
 * key already re-fires on exactly the event that matters, and folding the breakdown into it would page
 * again whenever any blocker anywhere changed shape without the org becoming any more reachable.
 *
 * One order anywhere means some cause can still reach the org, so this cause stays quiet. A refused read is not an empty tracker, and an empty tracker
 * means a finished org, which is the one silence that is healthy.
 *
 * @param state the facts the stall check reads: the orders found, the open rows, the waiting breakdown and the left-out count
 * @param state.orders the orders the gate has already found -- any one of them means the org is not stalled
 * @param state.openRows the count of open rows, or `null` when the read was refused
 * @param state.waiting the waiting breakdown the paragraph reads, or nothing when none was read
 * @param state.leftOut `leftOut` (#4205): the claimed rows whose sessions are working, which `openRows` does not count
 */
export function stalledOrder({ orders, openRows, waiting, leftOut = 0 }: {
        orders: unknown[]; openRows: number | null;
        waiting?: ReturnType<typeof waitingBreakdown>; leftOut?: number;
    }) {
  if (openRows === null || openRows === 0 || orders.length > 0) return null;
  return stalledCause({ openRows, leftOut, waiting });
}

function stalledCause({ openRows, leftOut, waiting }: { openRows: number; leftOut: number; waiting?: ReturnType<typeof waitingBreakdown>; }) {
  return {
    session: "ceo",
    cause: "org-stalled",
    subject: "org",
    discriminator: String(openRows),
    prompt: stalledPrompt({ openRows, leftOut, waiting }),
    causeKey: `ceo/org-stalled/${openRows}`,
  };
}

const STALLED_READ_BACKLOG = "READ THE BACKLOG AND SAY WHY, then act. Shapes measured here in the last two days: a gate whose "
  + "condition became TRUE and nobody lifted the label; a row waiting on a capability that has since "
  + "recovered; a runbook step that exists only as prose, so no cause can name it; a session stopped "
  + "on a question, which `herdr --session org agent list` shows as `blocked` and which no wake will "
  + "ever reach.\n"
  + "You are the only session asked this. Every minute the org is stalled is capacity nobody is "
  + "using, and until now the only thing that noticed was the chairman reading a terminal.";

function stalledPrompt({ openRows, leftOut, waiting }: { openRows: number; leftOut: number; waiting?: ReturnType<typeof waitingBreakdown>; }): string {
  return `NOTHING IS REACHABLE. The work gate found no cause of any kind this tick and ${openRows} `
    + "row(s) are open and could move, so every session is idle and will stay idle: no draft needs a "
    + "verdict, no row is claimable, no check is red, nothing is promotable.\n"
    + "That is NOT the org being finished. It means every one of those rows carries something that "
    + `stops it -- \`${BLOCKED_LABEL}\`, \`fleet-gated\`, \`epic\`, a lane, a claim -- and no cause can see past it.\n`
    + leftOutParagraph(leftOut)
    + waitingParagraph(openRows, waiting)
    + STALLED_READ_BACKLOG;
}

/**
 * The waiting conditions, as a paragraph, or `""` when no row carries one.
 *
 * `describeWaiting` RATHER THAN A SECOND COPY OF THE WORDING. `waiting-condition.ts` is the one reader
 * of "this row is waiting on something" and it already owns how a wait is said out loud -- re-typing
 * "not before <date>" here is exactly the second-copy-of-a-predicate shape that module's own header
 * refuses.
 *
 * EMPTY IS A REAL ANSWER AND MUST STAY ONE. A stall where nothing declares a wait is the original
 * defect -- every row stopped by a label, a lane or a claim -- and the existing wording below is what
 * says so. This returns "" for that state rather than a paragraph saying "0 rows are waiting", so the
 * unexplained stall reads exactly as it did before #1935.
 *
 * The answers group names the session rather than counting, because a question owed is the one group a reader can clear in the same turn: a date cannot be
 * hurried and a blocking row is someone else's work. A date-parked row whose done-when needs a merge cannot close while nothing is claimable, so a stall can
 * sustain itself across a date boundary.
 *
 *
 * @param reachable the rows that could move, which is what `openRows` counts
 * @param waiting the waiting breakdown the paragraph is made from, or nothing when no row carries one
 */
function waitingParagraph(reachable: number, waiting?: ReturnType<typeof waitingBreakdown>) {
  if (!waiting || waiting.total === 0) return "";
  const lines = [`SEPARATELY, AND NOT IN THAT ${reachable}: ${waiting.total} of the `
    + `${reachable + waiting.total} open row(s) carry a machine-readable waiting condition, which this `
    + "gate read on this tick. They are filtered out of the count above because they genuinely are not "
    + "startable -- but they are why the pool is empty, and nothing has ever said so.\n"];
  if (waiting.dates.length > 0) lines.push(datesLine(waiting.dates));
  if (waiting.blocked.length > 0) lines.push(blockedLine(waiting.blocked));
  if (waiting.answers.length > 0) lines.push(answersLine(waiting.answers));
  lines.push(WAITING_READ_NOTE);
  return lines.join("");
}

function datesLine(dates: ReturnType<typeof waitingBreakdown>["dates"]): string {
  return `  ${dates.reduce((n, d) => n + d.numbers.length, 0)} on a date: `
    + `${dates.map((d) => `${d.numbers.length} ${describeWaiting({ kind: "date", date: d.date })} `
      + `(${nameRows(d.numbers)})`).join("; ")}. THE EARLIEST IS ${dates[0].date}.\n`;
}

function blockedLine(blocked: ReturnType<typeof waitingBreakdown>["blocked"]): string {
  return `  ${blocked.length} on another row: ${blocked
    .slice(0, WAITING_ROWS_NAMED)
    .map((b) => `#${b.number} ${describeWaiting({ kind: "row", numbers: b.on })}`).join("; ")}`
    + `${blocked.length > WAITING_ROWS_NAMED ? ` +${blocked.length - WAITING_ROWS_NAMED} more` : ""}.\n`;
}

function answersLine(answers: ReturnType<typeof waitingBreakdown>["answers"]): string {
  return `  ${answers.reduce((n, a) => n + a.numbers.length, 0)} on a session's answer: `
    + `${answers.map((a) => `${a.numbers.length} `
      + `${describeWaiting({ kind: "answer", session: a.session })} (${nameRows(a.numbers)})`).join("; ")}`
    + ". THAT SESSION REMOVING THE LABEL IS THE ACT OF ANSWERING, and it is the only thing that "
    + "releases these rows.\n";
}

const WAITING_READ_NOTE = "\"The org is waiting until <date>\" is a SCHEDULE and a valid answer -- say it and stop, "
  + "rather than reading twenty rows to re-derive it. But check the earliest date actually clears "
  + "something: a date-parked row whose done-when needs a merge cannot close while nothing is "
  + "claimable, so a stall can sustain itself across a date boundary.\n";

/**
 * `#1 #2 #3 +4 more` -- exact count, capped enumeration.
 * @param numbers the row numbers to name
 */
function nameRows(numbers: number[]) {
  const shown = numbers.slice(0, WAITING_ROWS_NAMED).map((n) => `#${n}`).join(" ");
  const rest = numbers.length - WAITING_ROWS_NAMED;
  return rest > 0 ? `${shown} +${rest} more` : shown;
}

/**
 * Says how many claimed rows were left out of the reachable count (#4205), so a reader can tell "nothing moves" from "everything that moves is claimed".
 * @param leftOut the number of claimed rows left out, whose sessions are working
 */
function leftOutParagraph(leftOut: number) {
  return leftOut > 0 ? `NOT IN THAT COUNT: ${leftOut} claimed row(s) with a working session were left out, because a claim whose session is working is moving.\n` : "";
}

/**
 * Do the work the gate is allowed to do itself, and return only what still needs a session.
 *
 * THE RELAY TURN THIS REMOVES, MEASURED ON MERGED PULL REQUESTS. #1730 and #1748 both carried a
 * `convinced` verdict from a reviewer, and on both a session then woke, read the verdict the gate had
 * ALREADY PARSED, ran one `gh pr ready`, and wrote a comment restating it: *"Marked ready by
 * product-manager. reviewer-2's verdict at f47c2ee6 says convinced"*. Across the last 25 merged PRs the
 * median open-to-merge was SIX MINUTES, so this was never a queue problem -- it was a model turn spent
 * relaying a machine-readable fact between two machines.
 *
 * AND THE ROLE DOC ALREADY SAID SO. `.agent-org/roles/reviewer.md` line 129: "a provisional
 * `convinced` IS the verdict: **the author marks ready on it**". `product-manager` was never supposed to
 * be in this path; the gate put them there by having no way to act, only to wake.
 *
 * FAILURE FALLS BACK RATHER THAN DISAPPEARING. A refused or errored `gh` call re-delivers the original
 * order, so the worst case is exactly today's behaviour and a line on stderr saying why. An action that
 * silently swallowed its failure would turn a visible wake into an invisible nothing, which is the
 * direction this repository has paid for before.
 *
 * A DRAIN DOES NOT WITHHOLD IT, and that is not an oversight: `draft-convinced-not-ready` is not in
 * `START_CAUSES` because marking a reviewed draft ready FINISHES work in flight rather than starting
 * any. A drain wants exactly this to happen.
 *
 * A pull request in another repository is marked ready in that repository, so its `repo` goes with the action.
 *
 * @param orders the orders the gate decided this tick, some carrying a ready-flip `action`
 * @param run how `gh` is run, `defaultRun` by default
 * @param log where each action's outcome is written, stderr by default
 */
export function performActions(orders: any[], run: RunCommand = defaultRun, log: LogLine = (line) => process.stderr.write(line)): ActionsPerformed {
  const delivered: ReturnType<typeof performActions>["delivered"] = [];
  let performed = 0;
  for (const order of orders) {
    performed += performOrder({ order, run, log, delivered });
  }
  return { delivered, performed };
}

function performOrder({ order, run, log, delivered }: { order: Parameters<typeof performActions>[0][number]; run: (commandArguments: string[]) => string; log: (line: string) => void; delivered: ReturnType<typeof performActions>["delivered"]; }): number {
  const { action, ...rest } = order;
  if (!action) {
    delivered.push(order);
    return 0;
  }
  if (refuseHeldDraft({ action, order, run, log })) return 0;
  return markReadyOrReport({ action, order, rest, run, log, delivered });
}

function refuseHeldDraft({ action, order, run, log }: { action: Parameters<typeof performActions>[0][number]; order: Parameters<typeof performActions>[0][number]; run: RunCommand; log: LogLine; }): boolean {
  const held = draftHeldBy(action, run);
  if (held === null) return false;
  log(`HELD pr-${action.pr} (${order.cause}), not marked ready and no session asked to: ${held}\n`);
  return true;
}

function markReadyOrReport({ action, order, rest, run, log, delivered }: { action: Parameters<typeof performActions>[0][number]; order: Parameters<typeof performActions>[0][number]; rest: Parameters<typeof performActions>[0][number]; run: (commandArguments: string[]) => string; log: (line: string) => void; delivered: ReturnType<typeof performActions>["delivered"]; }): number {
  let performed = 0;
  try {
    markReadyAndSay({ action, order, run, log, counted: () => { performed += 1; } });
    return performed;
  } catch (error: any) {
    reportNotMarked({ action, rest, reason: error?.message ?? error, log, delivered });
    return performed;
  }
}

function reportNotMarked({ action, rest, reason, log, delivered }: { action: Parameters<typeof performActions>[0][number]; rest: Parameters<typeof performActions>[0][number]; reason: unknown; log: (line: string) => void; delivered: ReturnType<typeof performActions>["delivered"]; }): void {
  log(`COULD NOT ${action.kind} pr-${action.pr}: ${reason} `
    + `-- delivering to ${rest.session} instead\n`);
  delivered.push(rest);
}

function markReadyAndSay({ action, order, run, log, counted }: { action: Parameters<typeof performActions>[0][number]; order: Parameters<typeof performActions>[0][number]; run: (commandArguments: string[]) => string; log: (line: string) => void; counted: () => void; }): void {
  rows().markPullReady({ number: action.pr, repo: action.repo, run });
  counted();
  log(`DID ${action.kind} pr-${action.pr} (${order.cause}) -- no session woken\n`);
}

/**
 * HEY-305: why the draft the ready-flip `action` is for is a draft on purpose, or null when nothing holds it: a `hold:` label, or a person's draft or dequeue, read through `run`. A read that fails holds it too, and the next tick asks again.
 */
function draftHeldBy(action: ReadyFlipAction, run: RunCommand): string | null {
  if (action.holders?.length) return `it carries ${action.holders.join(", ")}`;
  const hold = personHoldVerdict({ number: action.pr, repo: action.repo ?? repositoryNow(), run });
  return hold.kind === "clear" ? null : hold.why;
}

/**
 * Everything the gate decided NOT to say, said on stderr where the tick log already reads.
 *
 * TWO KINDS OF SILENCE, ONE PLACE TO READ THEM. A row shelved on B4 and a cause withheld by a drain
 * are both work the gate can see and is deliberately not offering -- and both are invisible from the
 * orders alone, which is exactly how a starved queue reads as a quiet one. Neither costs a model turn.
 *
 * THE DRAIN LINE NAMES THE FILE ON PURPOSE. A marker left behind after a transfer would starve the org
 * for as long as nobody thought to look for it, so every tick says where it is and how to remove it.
 *
 * (Split out of `main`, which reached `complexity` 16 when the drain branch landed.)
 *
 * @param options whether the drain marker is set, and the rows shelved
 * @param options.drain whether the drain marker file exists
 * @param options.blocked the rows shelved, each with the reason
 */
export function reportWithheld({ drain, blocked }: WithheldReport) {
  if (drain) {
    process.stderr.write(`DRAINING (${DRAIN_MARKER} exists): finishing work in flight, starting none. `
      + `Withheld: ${START_CAUSES.join(", ")}. Remove that file to reopen the queue.\n`);
  }
  for (const row of blocked) {
    process.stderr.write(`SHELVED row ${subjectMention(row)}: ${row.reason}\n`);
  }
}
