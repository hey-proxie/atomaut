/**
 * A waiting condition must name what it waits on in a form a machine can evaluate, so that it clears itself; a sentence in prose never does.
 */
import { ANSWER_PREFIX } from "../project/project-vocabulary.ts";
import { nextNotBefore, readingsDeclared, isCalendarUtc } from "../readings/reading-schedule.ts";
import type { AnswerRow, AnswerWait, LabelOrName, NotBeforeRow, ProseBlocker, ProseIssue, WaitingOn, WaitingRowWithComments } from "./waiting-condition.types.ts";
export { fleetHoldUntil, fleetHoldWorkers } from "../waiting-condition/fleet-hold-reading.ts";
export { ANSWER_PREFIX } from "../project/project-vocabulary.ts";

/**
 * The label prefix that says which session owes an answer on a row.
 *
 * IT LIVES HERE NOW RATHER THAN IN `work-gate.ts` (#2005), and the move is the fix rather than tidying.
 * A waiting condition spelled in the file that CONSUMES it can only ever be read by that consumer's own
 * code paths; this module's first line says it is the one reader of "this row is waiting on something",
 * imported and never retyped, and that promise is only true of conditions declared in it. `work-gate.ts`
 * re-exports this name, so every existing importer is untouched.
 *
 * @see `answerOwedBy` for why the label, and not an assignee, is the mechanism.
 *
 * IMPORTED, NOT REDECLARED (#2619, child 3d of #69): `project-vocabulary.ts`'s field, re-exported under
 * this file's own established name so every existing importer -- `work-gate.ts` included -- keeps
 * working unchanged.
 */

/** The length of `YYYY-MM-DD` -- what tells a date-only `Not-before:` value from a timestamped one. */
const DATE_ONLY_LENGTH = 10;

/**
 * The instant a `Not-before:` value names, as an ISO timestamp.
 *
 * A DATE-ONLY VALUE IS MIDNIGHT UTC OF THAT DATE, and that reading is what makes #2113 a WIDENING rather
 * than a behaviour change: `waitingOn` used to shelve a row while `date > today` compared two ten-character
 * strings, and midnight-to-midnight gives the identical answer on every calendar-valid date-only value.
 * `waiting-condition.test.ts` pins that equivalence against the lexical rule it replaces rather than
 * against a handful of remembered cases.
 *
 * @param declared a value `notBeforeDate` returned
 */
export const notBeforeIso = (declared: string) =>
  declared.length === DATE_ONLY_LENGTH ? `${declared}T00:00:00Z` : declared;

/**
 * What this row is waiting on, or `null` when nothing is stopping it.
 *
 * PURE, and the three kinds are deliberately different mechanisms:
 *
 *   a row     -> GITHUB'S OWN `blockedBy`. Not a convention this org invented: `gh issue create` already
 *                takes `--blocked-by`, `gh issue list --json blockedBy` already returns it, the GitHub UI
 *                already renders it, and the gate already makes that call. Zero new vocabulary, and the
 *                edge is enforced by GitHub rather than by a parser of ours.
 *   a date    -> the `Not-before:` field above, because GitHub has no equivalent. SINCE #2113 that field
 *                may also name an HOUR, and this is why the comparison is PARSED TIME rather than the
 *                string compare it was: `date > today` against a ten-character `today` reads a timestamp
 *                as greater than its own date-prefix, which would shelve a 6-hour wait for a whole day.
 *   a session -> the `answer:<session>` LABEL, because the referent is neither a row nor a date and
 *                GitHub's assignee field cannot name one of eight sessions sharing four accounts.
 *
 * ONLY AN OPEN BLOCKER COUNTS. `blockedBy.nodes` keeps closed rows in the list, and a closed blocker is
 * a condition that HAS CLEARED -- reading it as still blocking is the rot this module exists to remove.
 *
 * THE ORDER OF THE THREE IS NOT ARBITRARY: the existing two are asked FIRST, so every row that already
 * had a wait reports the same condition it reported before #2005. The new kind can only ever change the
 * answer for a row that was previously reported as waiting on NOTHING -- which is the whole defect and
 * nothing else.
 *
 * @param row the object with `blockedBy`, `body`, `comments`, and 1 more
 * @param row.blockedBy PURE, and the three kinds are deliberately different mechanisms: a row -> GITHUB'S OWN `blockedBy`.
 * @param row.blockedBy.nodes the list of object with `number`, `state`
 * @param row.body the string
 * @param row.comments the list of object with `body`
 * @param row.labels the list of object with `name` or string
 * @param [today] an ISO `YYYY-MM-DD`
 * @param [nowMs] the caller's clock, injected the way `fleetWaitingOn` already injects one --
 *   a test moves time without a global stub. ONLY A TIMESTAMPED `Not-before:` READS IT; a date-only
 *   value is measured against `today`, so every caller that never had a clock is unchanged.
 */
export function waitingOn(row: WaitingRowWithComments, today: string = todayIso(), nowMs: number = Date.now()): WaitingOn {
  const open = (row?.blockedBy?.nodes ?? []).filter((n) => String(n?.state ?? "OPEN").toUpperCase() === "OPEN");
  if (open.length > 0) return { kind: "row", numbers: open.map((n) => Number(n.number)) };
  const date = declaredNotBefore(row);
  if (date !== null && notBeforeIsFuture(date, today, nowMs)) return { kind: "date", date };
  return answerWaitOf(row);
}

function answerWaitOf(row: AnswerRow = {}): AnswerWait | null {
  const session = answerOwedBy(row);
  return session === null ? null : { kind: "answer", session };
}

/**
 * The session that owes an answer on this row, or `null`.
 *
 * A LABEL AND NOT AN ASSIGNEE, and the data decided that rather than taste: `repos/:o/:r/assignees`
 * answers with FOUR accounts which the EIGHT sessions share, so an assignee structurally cannot say
 * WHICH session owes the answer -- the only thing this needs to express.
 *
 * ONE PER SESSION, NOT ONE PER INSTANCE, so it joins `session:*` and `hold:*` rather than rotting the
 * vocabulary the way `branch:agent/...` and `worktree:/private/tmp/...` already have.
 *
 * AN EMPTY SESSION NAME IS NOT A SESSION. A bare `answer:` names nobody, so it is no more a referent than
 * `blocked` is -- and a wait on nobody is exactly the referent-less claim this module exists to refuse.
 * It reads as NOT waiting, which leaves the row visible for someone to find: the same fail-open choice
 * `notBeforeDate` makes for a malformed date.
 *
 * FIRST MATCH WINS on a row carrying two. That cannot happen by the label's own rule (one per session),
 * and if it ever does, naming one owner beats naming none -- the row is held either way, and the
 * `answer-owed` cause wakes BOTH of them independently.
 *
 * @param row the row, whose labels name the sessions that owe an answer
 * @param row.labels the list of object with `name` or string
 */
export function answerOwedBy(row: AnswerRow): string | null {
  return answersOwedBy(row)[0] ?? null;
}

/**
 * EVERY session that owes an answer on this row, in label order -- `answerOwedBy` is this list's first
 * entry, so there is ONE decision about what counts as a session name (#2202). The close path needs the
 * whole list rather than the first: a row that closes while two sessions owe it an answer has two
 * questions outstanding, and naming one of them would be the silent-void defect at half the size.
 *
 * WHY THE CLOSE PATH ASKS AT ALL. This wait is the one that is EXTINGUISHED rather than cleared by an
 * unrelated event: `readOpenRows` is `--state open`, so the instant a merge closes the row it leaves the
 * population `answer-owed` reads, and the wake stops with nothing saying it stopped. Measured
 * 2026-09-22 on #1936, #1970 and #2034 -- each labelled 5m23s to 14m45s before a merged PR closed it,
 * none of the three questions ever answered (`docs/operational-lessons.md`, "a merged PR's close voids
 * `answer:<session>`"). A waiting condition must clear ITSELF, and being answered is the only event that
 * may do it.
 *
 * @param row the row, whose labels name the sessions that owe an answer
 * @param row.labels the list of object with `name` or string
 */
export function answersOwedBy(row: AnswerRow): string[] {
  const sessions = [];
  const labels = row?.labels ?? [];
  for (const label of labels) {
    const session = answerLabelSession(label);
    if (session) sessions.push(session);
  }
  return sessions;
}

function answerLabelSession(label: LabelOrName): string {
  const name = String((label as any)?.name ?? label);
  return name.startsWith(ANSWER_PREFIX) ? name.slice(ANSWER_PREFIX.length).trim() : "";
}

/**
 * The date a row is held until: its reading schedule's next reading when the row declares one AND the caller supplied its comments, else
 * its `Not-before:` line (#4638).
 *
 * `Reading: <n> at T` lines supersede `Not-before:` because the schedule is the whole truth and the older line is what the last taker
 * left behind. WITHOUT THE COMMENTS THE SCHEDULE CANNOT BE READ -- the receipts are comments -- so a caller that never fetched them gets
 * today's `Not-before:` answer, unchanged, rather than a wait on a reading that was posted yesterday. A row with no `Reading:` line takes
 * the old path whatever the caller holds.
 * @param row the row's body, and its comments when the caller fetched them
 */
function declaredNotBefore(row: NotBeforeRow | undefined): string | null {
  const body = row?.body ?? null;
  if (!Array.isArray(row?.comments) || readingsDeclared(body).length === 0) return notBeforeDate(body);
  return nextNotBefore({ body, comments: row.comments });
}

/**
 * The `Not-before:` value, or `null` -- a `YYYY-MM-DD` date, or a `YYYY-MM-DDTHH:MM:SSZ` instant.
 *
 * A BODY FIELD RATHER THAN A LABEL, deliberately. GitHub has no native "wait until a date", so this one
 * needs a convention -- and a `not-before:<date>` LABEL would mint a new label per date into a
 * vocabulary that already shows exactly that rot: `branch:agent/task-inertness-caveat-792`,
 * `worktree:/private/tmp/wt-rla851` and a dozen more are per-instance labels nobody ever collected.
 *
 * A DECLARED BODY FIELD IS THIS REPOSITORY'S OWN PROVEN PATTERN, not an invention: `Acceptance:` and
 * `Closes:` are parsed out of PR bodies by `acceptance-commands.ts` and BLOCK THE MERGE. This is that
 * pattern applied to the other object type.
 *
 * THE OPTIONAL TIME IS #2113, AND IT IS WHY THE COMPARISON MOVED (see `waitingOn`). A date-only field
 * cannot express a wait shorter than a day, so a row whose last done-when turns true at a named HOUR
 * reads as startable from midnight: #2002 declared `Not-before: 2026-09-23` for a run the host timer
 * fires at 06:10Z, and from 00:20Z the org reported it as waiting on NOTHING for the ~5h50m in between.
 *
 * SECONDS REQUIRED WHEN A TIME IS GIVEN, matching `Fleet-hold-until:` -- and the widening is the reason
 * the whole comparison had to move to parsed time rather than gaining a regex. A `Not-before:` date is
 * always ten characters, so a lexical comparison was a chronological one for free; a timestamp is not,
 * and `waitingOn` compared `date > today` against a ten-character `today`. **A string is greater than its
 * own prefix**, so under a regex-only widening `Not-before: 2026-09-23T06:10:00Z` would have shelved the
 * row for ALL of 2026-09-23 and cleared at 2026-09-24T00:00Z: a 6-hour wait turned into an 18-hour-late
 * one, silently. Today's defect reads the row startable ~6h early; that one reads it shelved ~18h late.
 *
 * A MALFORMED VALUE IS NOT A WAIT -- it fails OPEN, so a typo leaves the row visible and someone finds
 * it, rather than hiding it silently until a human happens to read the body. A time without seconds, a
 * time without its `Z`, and an offset other than UTC are all malformed by that rule and all fail open.
 *
 * AN OPTIONAL `#{0,6}` HEADING PREFIX, because `Region`, `Done-when` and `Acceptance` are all written as
 * `## <Field>` in this repo's own row convention and `Not-before:` was written the same way on #1663 --
 * a bare-line-only regex silently read that row as having nothing stopping it (#1822).
 *
 * THE NAME STAYS `notBeforeDate` THOUGH THE VALUE MAY CARRY AN HOUR: it is the parser of the
 * `Not-before:` field, which is the thing every caller and every row body names.
 *
 * @param body the row's body text
 */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- a GitHub row with no body gives null (latestWaitClearedAt passes it unchecked), and BoardRow and ProseIssue leave body out
export function notBeforeDate(body: string | null | undefined): string | null {
  const match = /^[ \t]*#{0,6}[ \t]*Not-before:[ \t]*(\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}Z)?)[ \t]*$/im
    .exec(String(body ?? ""));
  if (!match) return null;
  return isCalendarUtc(notBeforeIso(match[1])) ? match[1] : null;
}

/**
 * Whether a declared `Not-before:` value is still in the future -- PARSED TIME, never a string compare.
 *
 * TWO INSTANTS RATHER THAN ONE, and the field's own granularity chooses between them. A date-only value
 * declares a CALENDAR DAY, so it is measured against the caller's `today` at midnight UTC -- which is
 * exactly the old lexical rule, and is what keeps every existing row's answer identical. A timestamped
 * value declares an INSTANT, so it is measured against the caller's clock; nothing else can tell 00:20Z
 * from 07:14Z on the same date, which is the whole of #2113.
 *
 * @param declared the `Not-before:` value, a date or an instant
 * @param today an ISO `YYYY-MM-DD`
 * @param nowMs the caller's clock, in milliseconds
 */
function notBeforeIsFuture(declared: string, today: string, nowMs: number) {
  const measuredAgainst = declared.length === DATE_ONLY_LENGTH
    ? Date.parse(`${today}T00:00:00Z`)
    : nowMs;
  return Date.parse(notBeforeIso(declared)) > measuredAgainst;
}

/**
 * Today as `YYYY-MM-DD`, UTC -- the same alphabet `Not-before:` is written in.
 *
 * VIA `Date.now()` RATHER THAN A BARE `new Date()`, so a test can move the clock without threading a
 * `today` parameter through every caller. `new Date()` with no argument reads the host clock directly
 * and ignores a stubbed `Date.now`, which is exactly how the first version of this passed a date test
 * that was not actually testing a date.
 * @param now the instant to read the date from, the current time by default
 */
export const todayIso = (now = new Date(Date.now())) => now.toISOString().slice(0, 10);

/**
 * THE GUARD ON THE RULE ITSELF -- rows that state a wait in PROSE and nowhere a machine can read it.
 *
 * WITHOUT THIS, THE FIX IS THE DEFECT. `agent-practices.md` now says a waiting condition goes in a field
 * rather than a sentence -- and that instruction is itself a sentence, in a document nothing checks. This
 * repository has proved twice over that it cannot keep such a rule by habit: `/clear` was one until
 * `wake.ts` mechanised it, and the author-prompt path bypassed even that. A rule with no witness decays
 * to exactly the state it was written to fix.
 *
 * A SMELL, NOT A VERDICT, and reported as one. A row may legitimately DISCUSS blocking -- this very
 * paragraph would match. So it names rows for a human to look at and never refuses anything; the
 * remedy is one `gh issue edit --add-blocked-by` or one `Not-before:` line, and "this row is only
 * talking about blockers" is a valid answer that costs a reader ten seconds.
 *
 * NIGHTLY RATHER THAN PER-TICK, deliberately: it is a hygiene question about the whole tracker, not a
 * question about whether there is work right now, and the gate's per-tick reads must stay small.
 *
 *
 * A row that carries `answer:<session>` has already done what this asks, and nagging a session that complied makes the smell noise.
 * @param issues the open rows, each with its number, body and count of blockers
 */
export function proseBlockers(issues: ProseIssue[] = []): ProseBlocker[] {
  const found = [];
  for (const issue of issues) {
    const quote = unwaitedProseQuote(issue);
    if (quote !== null) found.push({ number: Number(issue.number), quote });
  }
  return found;
}

function unwaitedProseQuote(issue: ProseIssue): string | null {
  if (((issue?.blockedBy?.totalCount ?? 0) > 0) || (notBeforeDate(issue?.body) !== null) || (answerOwedBy((issue as any)) !== null)) return null;
  const match = /(?:blocked (?:by|on)|waiting (?:on|for))[^.\n]{0,80}/i.exec(String(issue?.body ?? ""));
  return match ? match[0].trim() : null;
}
