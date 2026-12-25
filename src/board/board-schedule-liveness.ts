#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: say whether the board report's cron is still arriving, and comment once if not
import { existsSync } from "node:fs";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { REPO, ROOT, gh } from "./board-data.ts";
import { rows } from "../plugins/rows.ts";
import { editionDay } from "./board-discussion.ts";

const ISSUE = "20";
const REPORT_WORKFLOW = "board-report.yml";
const SUMMARY_WORKFLOW = "board-summary-check.yml";
const SUMMARY_DEADLINE_HOUR = 8;

/**
 * THE WORKFLOWS THIS WATCHDOG GUARDS -- both of them, and this list exists because there was one.
 *
 * #590: `board-liveness.yml`'s own header has always said it watches BOTH -- *"`board-report.yml` and
 * `board-summary-check.yml` report their own refusals... Neither can report not running"* -- and this
 * file guarded only the first, through a single constant. **The header claimed two and the code guarded
 * one, in the one place whose entire job is noticing silence.** So on 2026-09-08 `board-summary-check.yml`
 * stopped running for nineteen hours, nothing said so, and the first anyone knew was the following
 * morning when a missing summary turned main's own tip red and blocked every PR in the repository.
 *
 * A LIST rather than a second constant, because a second constant is what the first one became.
 * `board-liveness.test.ts` derives the expected set from the workflow's own header prose and fails if the
 * two diverge again -- the fact-stated-twice remedy this repository prefers over remembering.
 */
export const GUARDED_WORKFLOWS = ["board-report.yml", "board-summary-check.yml"];

/**
 * HAS THE SCHEDULE EVER FIRED, EVEN ONCE? — a SEPARATE, narrower question from everything above (#272).
 *
 * This file's own header argues against `gh run list` as the measure of a healthy edition, and that
 * argument stands: a run existing says nothing about whether it published, because the wrong half of
 * every day's cron pair exits successfully having done nothing. But #272 was not that -- `board-report.yml`
 * had ZERO runs of any kind beyond one hand dispatch, on EITHER of its two daily crons, the day after it
 * was added. The comment/summary inference above is blind to exactly this case: with no edition ever
 * published, `missedDays` only looks back `STALE_AFTER_DAYS`, and for a workflow under a day old that
 * window can span nothing but "too new to have a summary yet" -- which reads as ALIVE, not as evidence.
 *
 * So this asks GitHub directly whether the SCHEDULE TRIGGER has ever activated at all, independent of
 * what any run then did. `GRACE_HOURS` gives both daily windows (BST and GMT) a fair chance before
 * silence is read as death, rather than as the workflow simply not having reached its first window yet.
 */
const GRACE_HOURS = 36;

/**
 * How many days without an edition before this is a finding rather than a gap.
 *
 * THREE, and the number is argued rather than picked. One is normal: the gate refuses an edition when no
 * summary was written, which is the pipeline working. Two spans a weekend. Three consecutive days with no
 * edition is longer than any refusal this pipeline is designed to produce, so it is the first count at
 * which "the schedule is dead" beats "a summary was skipped" as an explanation — and it still has to say
 * which, because the count alone cannot.
 */
const STALE_AFTER_DAYS = 3;
const DAY_MS = 86_400_000;

/**
 * How long this check may be silent before its own quiet is worth a warning. 26 hours rather than 24:
 * the board publishes daily, so a full day plus a margin is the first gap that cannot be explained by
 * ordinary timing drift between one push and the next.
 */
const WATCHDOG_QUIET_HOURS = 26;

export const EXIT = { ALIVE: 0, STOPPED: 1, CANNOT_TELL: 2 };

/** The first line every published edition carries: `# Board report — 2026-09-06`. */
const EDITION_HEADING = /^#\s*Board report\s*[—-]\s*(\d{4}-\d{2}-\d{2})/m;

const summaryExists = (day: string) => existsSync(path.join(ROOT, "docs/board/summaries", `${day}.md`));

/**
 * Every refusal in the pipeline is reported by the job itself, so none can fire when the job does not run, and GitHub disables a scheduled workflow after 60 days without repository activity, silently. So this check runs on push, which is itself the activity, and it asks GitHub directly whether the schedule ever fired, because the edition inference cannot see a workflow too young to have a trail.
 * It reports the second guarded workflow by asking whether it ran this morning, since the edition inference cannot see a workflow that publishes nothing; this is not an early exit, so one dead workflow does not hide the other.
 * A run must exist by 08:00 London, its last window being 07:45, and the silence line is printed in every state, because a reader who sees editions arriving cannot tell the sentence is a day old.
 */
function main() {
  refuseUnknownFlags(["--post", "--issue"],
    { entry: import.meta.url, command: "pnpm run board:liveness" });
  const argv = process.argv.slice(2);
  const issue = argv.find((a) => a.startsWith("--issue="))?.split("=")[1] ?? ISSUE;
  if (neverFiredNow()) {
    reportNeverFired(argv, issue);
    process.exit(EXIT.STOPPED);
  }
  reportMissedSummaryWindow(argv, issue);
  reportEditionLiveness(argv, issue);
}

function neverFiredNow(): boolean {
  return scheduleNeverFired({
    events: workflowRunEvents(REPORT_WORKFLOW), createdAt: workflowCreatedAt(REPORT_WORKFLOW), now: new Date(),
  }) === true;
}

function reportNeverFired(argv: string[], issue: string) {
  announce({ code: EXIT.STOPPED,
    headline: `${REPORT_WORKFLOW}'s schedule has NEVER fired, on either daily cron`,
    detail: `Checked directly against GitHub's own run history (\`gh run list --workflow=${REPORT_WORKFLOW} `
      + `--json event\`), not inferred from editions -- a workflow this young has no comment/summary `
      + "trail to read yet, which is exactly the case the inference below cannot see. "
      + `https://github.com/${REPO}/issues/272 has the investigation.` }, argv, issue);
}

function reportMissedSummaryWindow(argv: string[], issue: string) {
  const missed = summaryMissedThisMorning();
  if (missed === true) {
    announce(summaryMissingVerdict(), argv, issue);
  }
}

function announce(verdict: { code: number; headline: string; detail: string; }, argv: string[], issue: string) {
  console.error(`${verdict.headline}\n  ${verdict.detail}`);
  if (argv.includes("--post")) postOnce(issue, verdict);
}

function summaryMissedThisMorning(): boolean | null {
  const londonNow = new Date();
  return missedTodaysWindow({
    runDays: scheduledRunDays(SUMMARY_WORKFLOW),
    today: editionDay(londonNow),
    londonHour: Number(new Intl.DateTimeFormat("en-GB",
      { timeZone: "Europe/London", hour: "2-digit", hour12: false }).format(londonNow)),
    afterHour: SUMMARY_DEADLINE_HOUR,
  });
}

function summaryMissingVerdict(): { code: number; headline: string; detail: string; } {
  return { code: EXIT.STOPPED,
    headline: `${SUMMARY_WORKFLOW} did not run this morning`,
    detail: `Its four daily crons should have produced a scheduled run before ${SUMMARY_DEADLINE_HOUR}:00 `
      + "London and none exists for today. That check is the only thing that warns a summary is missing "
      + "BEFORE the edition refuses -- and on 2026-09-08 it went quiet for nineteen hours, which no "
      + "staleness threshold could have caught: its own largest legitimate gap is about 22 hours. The "
      + `missing summary then turned main's tip red and blocked every PR in the repository. `
      + `https://github.com/${REPO}/issues/590 has the measurement.` };
}

function reportEditionLiveness(argv: string[], issue: string) {
  const bodies = commentBodies(issue);
  if (bodies === null) {
    console.error(`could not read issue ${issue} on ${REPO}. This is INCONCLUSIVE, not healthy: whether `
      + "editions are still arriving is unknown, and reporting unknown as fine is how a check comes to "
      + "mean nothing. Check `gh auth status`.");
    process.exit(EXIT.CANNOT_TELL);
  }
  const verdict = livenessVerdict({ lastDay: newestEditionDay(bodies), now: new Date(), hasSummary: summaryExists });
  printVerdict(verdict, argv, issue);
  process.exit(verdict.code);
}

function printVerdict(verdict: { code: number; headline: string; detail: string; }, argv: string[], issue: string) {
  const say = verdict.code === EXIT.ALIVE ? console.log : console.error;
  say(`${verdict.headline}${verdict.detail ? `\n  ${verdict.detail}` : ""}`);
  const silence = watchdogSilenceLine(hoursSincePreviousRun(gh, new Date()));
  if (silence) say(`  ${silence}`);
  if (verdict.code === EXIT.STOPPED && argv.includes("--post")) postOnce(issue, verdict);
}

/**
 * One comment per stale spell, not one per push. A warning that repeats is a warning people filter.
 * @param issue the report issue's number
 * @param verdict the verdict to report
 * @param verdict.code its exit code
 * @param verdict.headline its headline
 * @param verdict.detail its detail
 */
function postOnce(issue: string, verdict: { code: number; headline: string; detail: string; }) {
  const marker = `board editions: ${verdict.headline}`;
  const existing = rows().commentBodiesOfIssue({ repo: REPO, number: issue, run: gh });
  if (existing.some((body) => body.includes(marker))) {
    console.error("(already reported for this spell; not commenting again)");
    return;
  }
  rows().commentOnIssue({ repo: REPO, issue, run: gh, body:
    `**${marker}**\n\n${verdict.detail}\n\n---\n\nReported by \`pnpm run board:liveness\`, which runs on `
    + "push rather than on a schedule: a watchdog that is itself scheduled is disabled by the same "
    + "inactivity it exists to detect." });
}

/**
 * Every comment body on the report issue, or null when GitHub could not be asked.
 * A failed read returns null and never an empty list: an empty list reads as stopped, and "alive" would hide a dead schedule, so the caller exits 2 instead.
 * @param issue the report issue's number
 */
function commentBodies(issue: string) {
  try {
    return rows().commentBodiesOfIssue({ repo: REPO, number: issue, run: gh });
  } catch {
    return null;
  }
}

/**
 * The verdict, pure — so it is testable without a network, which is the only way a check about absence
 * can itself be shown to work. The IO around it is `main`. It asks about the edition, not the run: both workflows schedule two crons and gate on London's hour, so the wrong half of each pair exits successfully every day, and a run-based check would read green for a month with no edition. NO EDITION EVER is not the same as editions that stopped: the remedies differ, the first being a pipeline nobody has run and the second one that has died.
 * @param input what the verdict is read from
 * @param input.lastDay the day of the newest edition, or null
 * @param input.now the time of this check
 * @param input.hasSummary whether a summary was written for a day
 */
export function livenessVerdict({ lastDay, now, hasSummary }: { lastDay: string | null; now: Date; hasSummary: (day: string) => boolean; }): { code: number; headline: string; detail: string; } {
  const missed = missedDays({ lastDay, now, hasSummary });
  const withSummary = missed.filter((m) => m.summary);
  if (lastDay && daysSince(lastDay, now) < STALE_AFTER_DAYS) {
    return { code: EXIT.ALIVE, headline: `the last edition is ${lastDay}`, detail: "" };
  }
  const since = sinceText(lastDay, now);
  if (withSummary.length === 0) {
    return pipelineRefusedVerdict(since);
  }
  return stoppedAfterSummaryVerdict(since, withSummary);
}

function sinceText(lastDay: string | null, now: Date): string {
  if (!lastDay) {
    return "NO board edition has ever been published to this issue";
  }
  return `no board edition since ${lastDay} (${daysSince(lastDay, now)} days)`;
}

function pipelineRefusedVerdict(since: string): { code: number; headline: string; detail: string; } {
  return { code: EXIT.ALIVE, headline: since,
    detail: "and no summary was written for any of those days, so the 08:00 gate refused exactly as it "
      + "is designed to. This is the pipeline working, not the schedule dying -- the missing thing is "
      + "the summary, which `board-summary-check.ts` already warns about at 07:15 on the morning of the edition (the board moved it off 21:00 on 2026-09-08, `2a1bdd92`: a summary written the evening before is a forecast about a night that has not happened)." };
}

function stoppedAfterSummaryVerdict(since: string, withSummary: { day: string; summary: boolean; }[]): { code: number; headline: string; detail: string; } {
  return { code: EXIT.STOPPED, headline: since,
    detail: `and a summary WAS written for ${withSummary.length} of those days `
      + `(${withSummary.map((m) => m.day).join(", ")}), so the gate had no reason to refuse. Something is `
      + "stopping the 08:00 job from publishing, and the first thing to check is whether GitHub has "
      + "disabled the schedule: a scheduled workflow is disabled after 60 days without repository "
      + "activity, silently, and produces no run and no red mark when it is.\n"
      + "  gh workflow list --repo " + REPO + "\n"
      + "  gh workflow enable board-report.yml --repo " + REPO };
}

/**
 * @param day the London date, `YYYY-MM-DD`
 * @param now the time to measure to
 * @returns the whole days from the start of `day` to `now`
 */
export function daysSince(day: string, now: Date): number {
  return Math.floor((now.getTime() - Date.parse(`${day}T00:00:00Z`)) / DAY_MS);
}

/**
 * The days between the last edition and today, and whether each one had a summary written for it.
 *
 * This is what separates the two causes. A day with a summary and no edition accuses the SCHEDULE; a day
 * with neither accuses nobody — the gate refused exactly as designed.
 * @param input the last edition, the clock and the summary check
 * @param input.lastDay the day of the newest edition, or null
 * @param input.now the time to count to
 * @param input.hasSummary whether a summary was written for a day
 */
export function missedDays({ lastDay, now, hasSummary }: { lastDay: string | null; now: Date; hasSummary: (day: string) => boolean; }): { day: string; summary: boolean; }[] {
  const out = [];
  const start = lastDay ? Date.parse(`${lastDay}T00:00:00Z`) + DAY_MS : now.getTime() - STALE_AFTER_DAYS * DAY_MS;
  for (let timestamp = start; timestamp < now.getTime(); timestamp += DAY_MS) {
    const day = new Date(timestamp).toISOString().slice(0, 10);
    out.push({ day, summary: hasSummary(day) });
  }
  return out;
}

/**
 * The date of the newest published edition, or null when no comment looks like one.
 *
 * PARSED FROM THE EDITION'S OWN HEADING, not from the comment's `createdAt`. A re-run, an edit, or a
 * backfill would give a comment a timestamp that does not describe the day it reports on — and the board
 * reads the heading, so the heading is what "the last edition" means.
 * @param bodies the text of each comment on the report issue
 */
export function newestEditionDay(bodies: string[]): string | null {
  const days = bodies.map((body) => body.match(EDITION_HEADING)?.[1]).filter((d) => typeof d === "string");
  return days.length > 0 ? (days.sort().at(-1) ?? null) : null;
}

/**
 * The line the report carries about the WATCHDOG rather than about the board -- `null` when there is
 * nothing worth saying.
 *
 * Past the threshold it reads as a warning about this check, because a reader who sees "editions are
 * arriving" has no way to know the sentence is a day old. Under it, the gap is stated plainly and without
 * alarm: a number a reader can weigh beats a reassurance they cannot.
 *
 * UNREADABLE SAYS SO. A failed lookup is not "it ran recently" -- the same rule this file applies to
 * every other absence.
 *
 * @param hours how long since the watchdog last ran, in hours, or null when unknown
 * @param thresholdHours the silence, in hours, past which the line is a warning
 */
export function watchdogSilenceLine(hours: number | null, thresholdHours: number = WATCHDOG_QUIET_HOURS): string | null {
  if (hours === null) {
    return "This check could not read its own run history, so how long it has been silent is UNKNOWN. "
      + "Unknown is not recent.";
  }
  const rounded = Math.round(hours);
  if (hours >= thresholdHours) return watchdogWarningLine(rounded);
  return `This check last ran ${rounded}h ago.`;
}

function watchdogWarningLine(rounded: number): string {
  return `WARNING ABOUT THIS CHECK, NOT ABOUT THE BOARD: it last ran ${rounded}h ago. It runs on push `
    + "to main and nothing else, so a quiet spell here means nobody pushed -- and a missing edition in "
    + "that window would have gone unreported until now.";
}

/**
 * HOW LONG SINCE THIS WATCHDOG ITSELF LAST RAN, in hours -- `null` when the answer could not be had.
 *
 * #272. THIS CHECK RUNS ON `push` AND ONLY ON `push`, deliberately: a watchdog moved onto a cron is
 * disabled by the same repository inactivity it watches for, so `push` is the one trigger that cannot be
 * silenced by the condition it exists to detect. `board-liveness.test.ts` pins the absence of a
 * `schedule:` key for that reason.
 *
 * The cost of that choice is the gap this function closes: on a day nobody pushes to main, this check
 * does not run, and a missing edition goes unreported until the next push. Not noticed and nothing wrong
 * look identical from the outside -- which is the exact failure this whole file exists to end, turned on
 * the file itself.
 *
 * SO THE WATCHDOG REPORTS ITS OWN SILENCE rather than being given a second trigger. Two alternatives were
 * refused and the reasons are worth keeping: a `schedule:` contradicts the header and the pinned test,
 * and a second event trigger (`issues`, say) buys a workflow firing on every label change -- measured on
 * `ready-label-audit` the same day at 200 runs, 175 cancelled, 0 succeeded -- to cover a gap that has not
 * occurred once: `git log origin/main` shows a push on every one of the last 15 days.
 *
 * A number in the report costs one call and turns an unobservable absence into a printed line.
 * The workflow name is read from `GITHUB_WORKFLOW_REF`, never written here, because GitHub keeps a deleted workflow's history addressable by path and a guessed name then reads as a real, frozen answer. Outside Actions the answer is unknown rather than a guess, since a wrong answer is worse than none.
 * It reads index 1, not 0, because the newest run is this one, which is reporting on itself.
 * @param run runs a `gh` command and returns its output
 * @param now the time the silence is measured to
 * @param env the process environment, which names the workflow when running in Actions
 * @returns the hours since the previous run, or null when that cannot be had
 */
export function hoursSincePreviousRun(run: (args: string[]) => string, now: Date, env = process.env): number | null {
  const workflow = hostWorkflowFile(env);
  if (!workflow) return null;
  const runs = recentRunsOrNull(workflow, run);
  const previous = Array.isArray(runs) ? runs[1]?.createdAt : null;
  if (!previous) return null;
  const hours = (now.getTime() - new Date(previous).getTime()) / 3_600_000;
  return Number.isFinite(hours) ? hours : null;
}

function recentRunsOrNull(workflow: string, run: (args: string[]) => string): { createdAt?: string; }[] | null {
  try {
    return rows().workflowRunListOf({ repo: REPO, workflow, fields: "createdAt", limit: 2, run });
  } catch {
    return null;
  }
}

/** Exit codes, and the third is the one that matters. */
/**
 * THE WORKFLOW FILE THIS PROCESS IS RUNNING INSIDE, or `null` when it is not running in Actions.
 *
 * #1154. `GITHUB_WORKFLOW_REF` is `owner/repo/.github/workflows/<file>@<ref>`; the basename is what
 * `gh run list --workflow` takes. Reading it is the whole point: a name read from the run cannot name a
 * workflow that no longer exists, which is the defect this row is about.
 * The first `@` is cut, not the last, because a branch name may contain one, and cutting at the last would turn a valid run into unknown. A reusable workflow resolves to the called file, which is right here because the reported run is that one.
 * @param env the process environment, which holds `GITHUB_WORKFLOW_REF` when running in Actions
 */
export function hostWorkflowFile(env: NodeJS.ProcessEnv): string | null {
  const ref = env?.GITHUB_WORKFLOW_REF;
  if (typeof ref !== "string" || ref.trim() === "") return null;
  const path = ref.split("@")[0];
  const file = path.slice(path.lastIndexOf("/") + 1);
  return /^[\w.-]+\.ya?ml$/.test(file) ? file : null;
}

/**
 * Pure: given a workflow's recorded run events and how long it has existed, has its SCHEDULE genuinely
 * never fired? `null` -- too new to judge, or a lookup failed -- is deliberately distinct from both other
 * answers: a workflow added an hour ago having no scheduled run yet is not evidence of anything, and a
 * failed lookup must never be read as either "fine" or "dead".
 * Only a completed scheduled run counts, because a ghost run is registered with its trigger's event and never runs. A plain string still counts as completed, so the old shape does not turn a false green into a false alarm.
 * @param input the recorded events, the workflow's creation time, the clock and the grace period
 * @param input.events the recorded runs, or null when the lookup failed
 * @param input.createdAt when the workflow was registered, or null
 * @param input.now the time of this check
 * @param input.graceHours how long a new workflow is given before silence counts
 */
export function scheduleNeverFired({ events, createdAt, now, graceHours = GRACE_HOURS }: {
        events: (string | { event: string; status?: string; conclusion?: string | null; })[] | null;
        createdAt: string | null; now: Date; graceHours?: number;
    }): boolean | null {
  if (events === null || createdAt === null) return null;
  const fired = events.some((r) => (typeof r === "string" ? r : r.event) === "schedule"
    && (typeof r === "string" || (r.conclusion ?? null) !== null));
  if (fired) return false;
  const hoursSinceCreated = (now.getTime() - Date.parse(createdAt)) / 3_600_000;
  if (hoursSinceCreated < graceHours) return null;
  return true;
}

/**
 * Every recorded run's `event` field for a workflow. `null` when the lookup itself failed -- never an
 * empty array standing in for it, which would read identically to "genuinely zero runs" and turn a
 * network blip into a false "the schedule has never fired".
 * Status comes back too, because unfinished runs prove nothing; the filtering is left to `scheduleNeverFired`, the pure function a test can reach.
 * @param workflowFile the workflow's file name, like `board-report.yml`
 */
export function workflowRunEvents(workflowFile: string): string[] | null {
  try {
    return rows().workflowRunListOf({ repo: REPO, workflow: workflowFile, fields: "event,status,conclusion", limit: 100, run: gh });
  } catch {
    return null;
  }
}

/**
 * When a workflow was first registered with GitHub, or `null` if the lookup failed.
 * @param workflowFile the workflow's file name, like `board-report.yml`
 */
export function workflowCreatedAt(workflowFile: string): string | null {
  try {
    return rows().workflowCreatedAtOf({ repo: REPO, workflow: workflowFile, run: gh });
  } catch {
    return null;
  }
}

/**
 * The London dates of a workflow's SCHEDULED runs -- `null` if the lookup failed. Each is `editionDay`'s (#1355),
 * so a run and the edition it belongs to can never be filed under different days.
 * @param workflowFile the workflow's file name, like `board-report.yml`
 * @returns the London dates of its scheduled runs, or null when the lookup failed
 */
export function scheduledRunDays(workflowFile: string): string[] | null {
  try {
    return rows().workflowRunListOf({ repo: REPO, workflow: workflowFile, fields: "event,createdAt", limit: 100, run: gh })
      .filter((r: { event: string; }) => r.event === "schedule")
      .map((r: { createdAt: string; }) => editionDay(new Date(r.createdAt)));
  } catch {
    return null;
  }
}

/**
 * Did this workflow's schedule run at all on a given London day, asked AFTER its last daily window?
 *
 * NOT A STALENESS THRESHOLD, and that distinction is the whole of #590. The obvious check -- "the newest
 * scheduled run is more than N hours old" -- would NOT have caught this: `board-summary-check.yml` fires
 * four daily crons whose largest legitimate gap is about 22 hours, so the nineteen-hour silence that cost
 * the repository a morning sits comfortably inside any honest threshold. A check calibrated to a cadence
 * cannot see a gap shorter than that cadence's own worst case.
 *
 * The answerable question is narrower and exact: the workflow is *supposed* to have run today, and it is
 * now past the hour by which it should have. `null` when the day is not yet over for that workflow, or
 * the lookup failed -- never `false`, because "not yet" and "did not" are the two answers this whole file
 * exists to keep apart.
 *
 * @param input
 *   `runDays`: the London dates of this workflow's scheduled runs. `afterHour`: the London hour by which
 *   a run must have happened.
 * @param input.runDays `runDays`: the London dates of this workflow's scheduled runs.
 * @param input.today the London day being checked, `YYYY-MM-DD`
 * @param input.londonHour the current London hour
 * @param input.afterHour `afterHour`: the London hour by which a run must have happened.
 * @returns true = it should have run today and did not
 */
export function missedTodaysWindow({ runDays, today, londonHour, afterHour }: { runDays: string[] | null; today: string; londonHour: number; afterHour: number; }): boolean | null {
  if (runDays === null) return null;
  if (londonHour < afterHour) return null;
  return !runDays.includes(today);
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
