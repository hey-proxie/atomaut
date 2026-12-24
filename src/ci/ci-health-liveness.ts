#!/usr/bin/env node
// @ts-check
/**
 * It reads only the one workflow the project declares, and fixes no schedule.
 */
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { flagValue, refuseUnknownFlags } from "../lib/cli-flags.ts";
import { homeHostConfig, primarySettingsOf } from "../host/host-config.ts";
import { READY_LABEL } from "../claims/claim-labels.ts";
import { rows } from "../plugins/rows.ts";

/**
 * CANNOT TELL is never reported as healthy: a rate limit must not read as "nothing to see here", and the gate raises no order for it, so the tick prints it instead.
 */
export const VERDICT = Object.freeze({
  PRESENT: "PRESENT",
  NOT_YET: "NOT YET",
  SILENT: "SILENT",
  NO_COMMENT: "NO COMMENT",
  CANNOT_TELL: "CANNOT TELL",
});

/** Only PRESENT is a pass. NOT YET is not a finding, and CANNOT TELL is not a pass either. */
export const EXIT = Object.freeze({ PRESENT: 0, NOT_YET: 3, SILENT: 1, NO_COMMENT: 1, CANNOT_TELL: 2 });

/**
 * The hours a scheduled run may come late before the week counts as missing. GitHub has started scheduled runs about five hours late, so six hours clears that with an hour over; a longer grace only delays the finding, and a shorter one offers a week that is merely late.
 */
export const GRACE_HOURS = 6;
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 24 * MS_PER_HOUR;
const DAYS_PER_WEEK = 7;
const PAGE_SIZE = 100;

/** a cron slot in UTC; weekday 0 is Sunday */
export type Slot = { minute: number, hour: number, weekday: number };
export type Run = { id: number, event: string, created_at: string, conclusion?: string | null, status?: string | null };
/** one tracker's repository to look in; `key` is the tracker's (#4080), absent for a flag-named one */
export type Declared = { repo: string, workflow: string, issue: number, key?: string };

/**
 * @param date the instant whose UTC day is read
 * @returns the UTC day as `YYYY-MM-DD`
 */
const dayOf = (date: Date): string => date.toISOString().slice(0, "YYYY-MM-DD".length);

/**
 * `scripts/ci-health.mjs`'s `commentHeading`, restated here because that file is the project's and this is the tool's.
 * @param date the day the week is named by, as `YYYY-MM-DD`
 */
export const commentHeading = (date: string) => `## CI health, week of ${date}`;

export type Reading = { verdict: string, slotAt: string | null, graceEndsAt: string | null, heading: string | null, runId: number | null, detail: string };

/**
 * @param unread what could not be read, so the line says WHICH half is unknown
 */
const cannotTell = (unread: string[]): Reading => ({ verdict: VERDICT.CANNOT_TELL, slotAt: null, graceEndsAt: null, heading: null, runId: null,
  detail: `could not read ${unread.join("; ")}. This is INCONCLUSIVE, not healthy.` });

/**
 * `gh`, as this reading runs it: stdin ignored, a buffer for 32 pages of `PAGE_SIZE` KiB, and what it prints on stderr kept to the failure's message. The code host starts the program, when a read first needs it.
 * @param args the arguments to `gh`
 */
const gh = (args: string[]): string => rows().runnerWith({ maxBuffer: 32 * PAGE_SIZE * 1024, echo: false })(args);

function main() {
  refuseUnknownFlags(["--repo=", "--workflow=", "--issue="], { entry: import.meta.url, command: "node src/ci/ci-health-liveness.ts" });
  const readings = readCiHealthAll(declaredByFlags(), new Date());
  const several = readings.length > 1;
  for (const { repo, reading } of readings) logReading(reading, several ? repo : "");
  process.exit(exitFor(readings.map(({ reading }) => reading)));
}

function logReading(reading: Reading, named: string) {
  console.log(readingLine(reading, named));
  for (const order of ciHealthOrders(reading, named)) console.log(`gate offer to ${order.session} [${order.causeKey}]: ${order.prompt.split("\n")[0]}`);
}

/**
 * The three flags together override the declaration, so a live reading needs no edit to the project's declaration.
 */
function declaredByFlags(): { declared: Declared[]; } | { refusal: string; } {
  const [repo, workflow, issue] = ["repo", "workflow", "issue"].map((name) => flagValue(process.argv.slice(2), name));
  if (repo === undefined && workflow === undefined && issue === undefined) return declaredByProject();
  const isMissingFlag = !repo || !workflow || !/^[1-9]\d*$/.test(issue ?? "");
  if (isMissingFlag) return { refusal: "the flags (--repo, --workflow and --issue must be given together, the issue a positive integer)" };
  return { declared: [{ repo, workflow, issue: Number(issue) }] };
}

/** The project's declaration, from the host's primary project's settings root (its checkout unless the host keeps them apart). */
function declaredByProject(): { declared: Declared[]; } | { refusal: string; } {
  const host = homeHostConfig();
  const checkout = primarySettingsOf(host);
  if (!checkout) return { refusal: `the project declaration (the host names no checkout for its primary project ${host.primary})` };
  return declarationAt(checkout);
}

function declarationAt(checkout: string): { declared: Declared[]; } | { refusal: string; } {
  try {
    return declarationFrom(readFileSync(join(checkout, ".agent-org", "project.json"), "utf8"));
  } catch (cause) {
    return { refusal: `the project declaration (${cause instanceof Error ? cause.message : String(cause)})` };
  }
}

/**
 * The project's declaration of WHICH workflow and WHICH issue, beside `units.traceWeeklyIssue`'s own: `units.ciHealthWorkflow` and
 * `units.ciHealthIssue`, looked for in the repository of EVERY declared tracker, each answering for itself. An absent or malformed declaration is a reason, never a default.
 * @param text the project's `.agent-org/project.json`
 */
export function declarationFrom(text: string): { declared: Declared[]; } | { refusal: string; } {
  const parsed: any = parseJsonOrUndefined(text);
  if (parsed === undefined) return { refusal: "the project declaration (it is not valid JSON)" };
  const trackers: any[] = Array.isArray(parsed?.tracker) ? parsed.tracker : [];
  const { ciHealthWorkflow: workflow, ciHealthIssue: issue } = parsed?.units ?? {};
  if (trackers.length === 0 || trackers.some((tracker) => typeof tracker?.repo !== "string" || tracker.repo === "")) {
    return { refusal: "the project declaration (it does not declare a `repo` for every entry of `tracker`)" };
  }
  if (typeof workflow !== "string" || workflow === "") return { refusal: "the project declaration (it does not declare units.ciHealthWorkflow, the workflow file name)" };
  if (!Number.isInteger(issue) || issue <= 0) return { refusal: "the project declaration (it does not declare units.ciHealthIssue, the report issue as a positive integer)" };
  return { declared: trackers.map((tracker) => ({ key: typeof tracker.key === "string" ? tracker.key : "", repo: tracker.repo, workflow, issue })) };
}

function parseJsonOrUndefined(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * THE EXIT OF SEVERAL READINGS: the most alarming one decides, so a healthy tracker never excuses another. A finding (SILENT, NO COMMENT) is KNOWN to be wrong and outranks
 * CANNOT TELL, which may be nothing; CANNOT TELL outranks NOT YET, which is only early; only all PRESENT is a pass.
 * @param readings the readings to combine into one exit code
 */
export function exitFor(readings: Reading[]): number {
  const code = { [VERDICT.PRESENT]: EXIT.PRESENT, [VERDICT.NOT_YET]: EXIT.NOT_YET, [VERDICT.SILENT]: EXIT.SILENT,
    [VERDICT.NO_COMMENT]: EXIT.NO_COMMENT, [VERDICT.CANNOT_TELL]: EXIT.CANNOT_TELL };
  const rank = [EXIT.PRESENT, EXIT.NOT_YET, EXIT.CANNOT_TELL, EXIT.SILENT];
  return readings.map((reading) => code[(reading.verdict as keyof typeof code)]).reduce((worst, next) => (rank.indexOf(next) > rank.indexOf(worst) ? next : worst), EXIT.PRESENT);
}

/**
 * One reading per declared tracker, in declaration order. A tracker whose lookup fails is CANNOT TELL for THAT tracker, and the others are read all the same:
 * a refusal on one repository is never allowed to hide another's verdict.
 * @param where the declared trackers, or the refusal that stands in for them
 * @param now the instant the readings are taken at
 * @returns one reading per tracker; `repo` is `""` for a refusal, which belongs to no tracker
 */
export function readCiHealthAll(where: { declared: Declared[]; } | { refusal: string; }, now: Date): { repo: string; reading: Reading; }[] {
  if ("refusal" in where) return [{ repo: "", reading: readCiHealth(where, now) }];
  return where.declared.map((declared) => {
    try {
      return { repo: declared.repo, reading: readCiHealth({ declared }, now) };
    } catch (cause) {
      return { repo: declared.repo, reading: cannotTell([`the lookup in ${declared.repo} (${cause instanceof Error ? cause.message.split("\n")[0] : String(cause)})`]) };
    }
  });
}

/**
 * The whole reading: declared or flagged facts in, one `Reading` out. Never throws for a failed lookup.
 * @param where the declared facts, or the refusal that stands in for them
 * @param now the instant the reading is taken at
 */
export function readCiHealth(where: { declared: Declared; } | { refusal: string; }, now: Date): Reading {
  if ("refusal" in where) return cannotTell([where.refusal]);
  return ciHealthLiveness({ now, ...readFacts(where.declared, now) });
}

/**
 * Everything the verdict needs, read from GitHub. `gh api` spends the CORE pool, so the account that runs this must be named by
 * the caller (`gh-api-budget.md`); this reads no other pool. Each tick makes these calls, never a model turn (`.claude/rules/org-routing-and-timers.md`).
 * A run list with no `workflow_runs` arrives as `undefined`, and the verdict takes it as it came.
 * @param declared the repository, workflow and report issue to read
 * @param declared.repo the repository the workflow lives in
 * @param declared.workflow the workflow file's name
 * @param declared.issue the report issue's number
 * @param now the instant the slot is measured from
 */
export function readFacts({ repo, workflow, issue }: Declared, now: Date) {
  const meta = attempt("the workflow's state", () => rows().workflowDefinitionOf({ repo, workflow, run: gh }));
  const text = attempt("the workflow file (cron)", () => rows().rawFileTextOf({ repo, path: meta.value?.path ?? `.github/workflows/${workflow}`, run: gh }));
  const slot = text.value === null ? null : slotFromWorkflow(text.value);
  const since = slot === null ? null : latestSlot(now, slot).toISOString().replace(".000", "");
  const runs = attempt("the workflow's `schedule` runs", () => rows().scheduledRunsOf({ repo, workflow, perPage: PAGE_SIZE, run: gh }));
  const comments = attempt("the report issue's comments", () => rows().reportCommentBodiesOf({ repo, issue, perPage: PAGE_SIZE, since, run: gh }));
  return {
    slot, runs: runs.value as Run[] | null, comments: comments.value, workflowState: meta.value?.state ?? null,
    unread: [meta, text, runs, comments].flatMap((r) => (r.why ? [r.why] : [])),
  };
}

/**
 * The one cron of a workflow file, as a UTC slot. `null` when there is not exactly one numeric `m h * * d` cron, because a slot
 * this cannot name is not one to guess: the verdict for it is CANNOT TELL.
 * @param workflowText the workflow file's text
 */
export function slotFromWorkflow(workflowText: string): Slot | null {
  const crons = [...workflowText.matchAll(/^\s*-\s*cron:\s*["']([^"'\n]+)["']/gm)].map((m) => m[1]);
  if (crons.length !== 1) return null;
  const fields = crons[0].trim().split(/\s+/);
  const [minute, hour, dayOfMonth, month, weekday] = fields;
  const numeric = (field: string) => /^\d{1,2}$/.test(field);
  const isUnsupportedCron = fields.length !== 5 || dayOfMonth !== "*" || month !== "*" || ![minute, hour, weekday].every(numeric);
  if (isUnsupportedCron) return null;
  const slot = { minute: Number(minute), hour: Number(hour), weekday: Number(weekday) % DAYS_PER_WEEK };
  return slot.minute < 60 && slot.hour < 24 && Number(weekday) <= DAYS_PER_WEEK ? slot : null;
}

/**
 * One lookup, whose failure is RECORDED and never read as empty: a thrown call or an unparseable answer is `{ value: null, why }`.
 * @template T
 * @param what names the read, for the failure line
 * @param read the lookup to run
 */
function attempt<T>(what: string, read: () => T): { value: T | null; why: string | null; } {
  try {
    return { value: read(), why: null };
  } catch (cause) {
    const message = cause instanceof Error ? cause.message.split("\n")[0] : String(cause);
    return { value: null, why: `${what} (${message})` };
  }
}

/**
 * The most recent slot at or before `now`.
 * @param now the instant the slot must be at or before
 * @param slot the cron slot in UTC
 * @param slot.minute the minute of the hour
 * @param slot.hour the hour of the day, in UTC
 * @param slot.weekday the day of the week, 0 for Sunday
 */
export function latestSlot(now: Date, { minute, hour, weekday }: Slot): Date {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, minute));
  for (let back = 0; back <= DAYS_PER_WEEK; back += 1) {
    const candidate = new Date(today.getTime() - back * MS_PER_DAY);
    if (candidate.getUTCDay() === weekday && candidate <= now) return candidate;
  }
  throw new Error(`no ${weekday}-day slot found within a week of ${now.toISOString()}`);
}

/**
 * THE VERDICT, PURE: a run list and a comment list are handed in, and `null` for either means that lookup failed.
 * `workflowState` is printed beside SILENT and decides nothing: a disabled schedule and a schedule that never fired are
 * both SILENT, and which one it is changes what `product-manager` does about it.
 * Nothing else reads the report's comments, and GitHub disables a schedule after 60 days without repository activity, silently, so a missing run reports nothing unless this asks for it.
 * @param facts the facts the verdict is decided from
 * @param facts.now the instant the verdict is read at
 * @param facts.slot the workflow's cron slot, or null when it could not be named
 * @param facts.runs the workflow's schedule runs, or null when the lookup failed
 * @param facts.comments the report issue's comment bodies, or null when the lookup failed
 * @param facts.workflowState the workflow's state as GitHub reports it, or null
 * @param facts.graceHours how many hours a run may come late before the week counts as missing
 * @param facts.unread the descriptions of the reads that failed
 */
export function ciHealthLiveness({ now, slot, runs, comments, workflowState = null, graceHours = GRACE_HOURS, unread = [] }: {
        now: Date; slot: Slot | null; runs: Run[] | null; comments: string[] | null; workflowState?: string | null;
        graceHours?: number; unread?: string[];
    }): Reading {
  const missing = unread.length > 0 ? unread : missingList(slot, runs, comments);
  if (slot === null || runs === null || comments === null) return cannotTell(missing);

  const slotAt = latestSlot(now, slot);
  const graceEndsAt = new Date(slotAt.getTime() + graceHours * MS_PER_HOUR);
  const run = scheduledRunInSlot(runs, slotAt);

  if (run === null) return noRunReading({ slotAt, graceEndsAt, graceHours, stillInGrace: now < graceEndsAt, comments, workflowState });
  return runReading({ run, slotAt, graceEndsAt, stillInGrace: now < graceEndsAt, comments });
}

function scheduledRunInSlot(runs: Run[], slotAt: Date): Run | null {
  const slotEnd = new Date(slotAt.getTime() + DAYS_PER_WEEK * MS_PER_DAY);
  const forSlot = runs.filter((r) => r.event === "schedule" && new Date(r.created_at) >= slotAt && new Date(r.created_at) < slotEnd)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  return forSlot[0] ?? null;
}

/** What the reading of a slot with a `schedule` run needs: the run, the slot's times, whether the grace still stands and the comments. */
type RunCase = { run: Run; slotAt: Date; graceEndsAt: Date; stillInGrace: boolean; comments: string[]; };

function runReading({ run, slotAt, graceEndsAt, stillInGrace, comments }: RunCase): Reading {
  const base = { slotAt: slotAt.toISOString(), graceEndsAt: graceEndsAt.toISOString() };
  const heading = headingForRun(run.created_at);
  const posted = comments.some((body) => body.startsWith(heading));
  const ran = `\`schedule\` run ${run.id} (${run.created_at}, ${run.conclusion ?? run.status ?? "unknown"})`;
  if (posted) return { ...base, verdict: VERDICT.PRESENT, heading, runId: run.id, detail: `${ran} and "${heading}" are both present` };
  return { ...base, verdict: stillInGrace ? VERDICT.NOT_YET : VERDICT.NO_COMMENT, heading, runId: run.id,
    detail: `${ran} exists and "${heading}" is not on the report issue${stillInGrace ? `; grace ends ${graceEndsAt.toISOString()}` : ""}` };
}

/**
 * The reads that are missing when a needed read is null: the slot's cron, the schedule runs and the report comments, each named when it is null.
 * @param slot the workflow's cron slot, or null
 * @param runs the workflow's schedule runs, or null
 * @param comments the report issue's comments, or null
 * @returns the missing reads' descriptions
 */
function missingList(slot: Slot | null, runs: Run[] | null, comments: string[] | null): string[] {
  return [slot === null && "the workflow's one cron slot (none, or not a plain `m h * * d`)",
    runs === null && "the workflow's `schedule` runs", comments === null && "the report issue's comments"].filter((m) => typeof m === "string");
}

/** What the no-run reading needs: the slot's times, the grace, whether it still stands, the comments and the workflow state. */
type NoRunCase = { slotAt: Date; graceEndsAt: Date; graceHours: number; stillInGrace: boolean; comments: string[]; workflowState: string | null; };

/**
 * The reading for a slot with no `schedule` run: NOT_YET while the grace stands, SILENT once it has passed, each naming the workflow state and any CI-health comment.
 * @param need the slot's times, the grace, the comments and the workflow state
 * @returns the reading
 */
function noRunReading(need: NoRunCase): Reading {
  const { slotAt, graceEndsAt, graceHours, stillInGrace, comments, workflowState } = need;
  const base = { slotAt: slotAt.toISOString(), graceEndsAt: graceEndsAt.toISOString() };
  const anyComment = comments.some((body) => body.startsWith("## CI health, week of "));
  const beside = `workflow state: ${workflowState ?? "unread"}${anyComment ? "; a CI-health comment exists, but no `schedule` run produced one for this slot" : ""}`;
  return stillInGrace
    ? { ...base, verdict: VERDICT.NOT_YET, heading: null, runId: null, detail: `no \`schedule\` run yet; grace ends ${graceEndsAt.toISOString()} (${beside})` }
    : { ...base, verdict: VERDICT.SILENT, heading: null, runId: null, detail: `no \`schedule\` run of the ${slotAt.toISOString()} slot, ${graceHours} h grace over (${beside})` };
}

/**
 * The week the comment is about: the seven whole UTC days before the run's day (`weeklyWindow`). The project's script names the week that ENDED: a run on UTC day D posts under the heading for D minus seven days.
 * The day used is the run's own UTC day, so a run delayed past midnight is still looked for under the heading it would have written, and a dispatch on another day cannot stand in for the scheduled run.
 * @param runCreatedAt the run's creation time, as GitHub gives it
 */
export function headingForRun(runCreatedAt: string) {
  const runDay = new Date(`${dayOf(new Date(runCreatedAt))}T00:00:00Z`);
  return commentHeading(dayOf(new Date(runDay.getTime() - DAYS_PER_WEEK * MS_PER_DAY)));
}

/**
 * One line a person or a tick log can read. `repo` names the tracker's repository when more than one is read, so two lines are told apart; with one it is left out.
 * @param reading the reading the line states
 * @param repo the tracker's repository, or `""` when only one is read
 */
export function readingLine(reading: Reading, repo: string = "") {
  return `ci-health liveness${repo === "" ? "" : ` (${repo})`}: ${reading.verdict}${reading.slotAt ? ` -- slot ${reading.slotAt}` : ""}: ${reading.detail}`;
}

/**
 * THE GATE'S OFFER to `product-manager`, in `rowOffBoardOrders`'s shape, and that shape is the gate's own: `work-gate.ts`'s `decide` pushes it in one line.
 * `repo` is the tracker's repository when several are read: it joins the key, so a miss in
 * each tracker is its own question, and it is named in the prompt. Only SILENT and NO COMMENT are offered: PRESENT and NOT YET
 * are nothing to do, and CANNOT TELL is not a finding about the week (the tick prints it on stderr), so no order is raised for it.
 *
 * KEYED ON THE SLOT AND THE VERDICT, so a settled question is the same string and the wake ledger does not re-ask it, while a
 * SILENT week that becomes NO COMMENT (or a new week) is a new question.
 * @param reading the reading the offer is made from
 * @param repo the tracker's repository, or `""` when only one is read
 */
export function ciHealthOrders(reading: Reading, repo: string = ""): { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; }[] {
  if (reading.verdict !== VERDICT.SILENT && reading.verdict !== VERDICT.NO_COMMENT) return [];
  const discriminator = `${repo === "" ? "" : `${repo}/`}${reading.slotAt}/${reading.verdict.replace(" ", "-").toLowerCase()}`;
  return [{
    session: "product-manager",
    cause: "ci-health-missing",
    subject: "ci-health",
    discriminator,
    prompt: ciHealthOrderPrompt(reading, repo),
    causeKey: `product-manager/ci-health-missing/${discriminator}`,
  }];
}

function ciHealthOrderPrompt(reading: Reading, repo: string): string {
  const half = reading.verdict === VERDICT.SILENT ? "the `schedule` run" : "the comment on the report issue";
  return `The week's CI-health report did not arrive: ${half} is missing (${reading.verdict}).\n${readingLine(reading, repo)}\n`
    + `A finding is a row: file it \`${READY_LABEL}\` with the cause named (a schedule GitHub disabled after 60 days without activity, a run that failed, `
    + "a comment the script refused) and its owner. THIS ORDER DOES NOT FIX THE SCHEDULE, and it is not raised again for the same slot and verdict.";
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
