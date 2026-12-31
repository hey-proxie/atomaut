// @ts-check
/**
 * The watchdog on the board's schedules: a schedule that does not run cannot report that it does not, so this asks from outside it.
 */

import { existsSync } from "node:fs";
import path from "node:path";

import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { gh, REPO, ROOT } from "./board-data.ts";
import { livenessVerdict,newestEditionDay } from "./board-schedule-liveness/edition-gap.ts";
import { announce, commentBodies, postOnce } from "./board-schedule-liveness/finding-comment.ts";
import { EXIT } from "./board-schedule-liveness/liveness-verdict.ts";
import type { LivenessVerdict } from "./board-schedule-liveness/liveness-verdict.types.ts";
import { summaryMissedThisMorning, summaryMissingVerdict } from "./board-schedule-liveness/missed-morning-run.ts";
import { scheduleNeverFired, workflowCreatedAt, workflowRunEvents } from "./board-schedule-liveness/never-fired.ts";
import { hoursSincePreviousRun, watchdogSilenceLine } from "./board-schedule-liveness/watchdog-silence.ts";

const ISSUE = "20";
const REPORT_WORKFLOW = "board-report.yml";

const summaryExists = (day: string) => existsSync(path.join(ROOT, "docs/board/summaries", `${day}.md`));

/**
 * Every refusal in the pipeline is reported by the job itself, so none can fire when the job does not run, and GitHub disables a scheduled workflow after 60 days without repository activity, silently. So this check runs on push, which is itself the activity, and it asks GitHub directly whether the schedule ever fired, because the edition inference cannot see a workflow too young to have a trail.
 * It reports the second guarded workflow by asking whether it ran this morning, since the edition inference cannot see a workflow that publishes nothing; this is not an early exit, so one dead workflow does not hide the other.
 * A run must exist by 08:00 London, its last window being 07:45, and the silence line is printed in every state, because a reader who sees editions arriving cannot tell the sentence is a day old.
 */
export function main(): number {
  refuseUnknownFlags(["--post", "--issue"],
    { entry: new URL("../commands/board/board-schedule-liveness-cli.ts", import.meta.url).href, command: "pnpm run board:liveness" });
  const argv = process.argv.slice(2);
  const issue = argv.find((a) => a.startsWith("--issue="))?.split("=", 2)[1] ?? ISSUE;
  if (isNeverFiredNow()) {
    reportNeverFired(argv, issue);
    return EXIT.STOPPED;
  }
  reportMissedSummaryWindow(argv, issue);
  return reportEditionLiveness(argv, issue);
}

function isNeverFiredNow(): boolean {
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

function reportEditionLiveness(argv: string[], issue: string): number {
  const bodies = commentBodies(issue);
  if (bodies === null) {
    console.error(`could not read issue ${issue} on ${REPO}. This is INCONCLUSIVE, not healthy: whether `
      + "editions are still arriving is unknown, and reporting unknown as fine is how a check comes to "
      + "mean nothing. Check `gh auth status`.");
    return EXIT.CANNOT_TELL;
  }
  const verdict = livenessVerdict({ lastDay: newestEditionDay(bodies), now: new Date(), hasSummary: summaryExists });
  printVerdict(verdict, argv, issue);
  return verdict.code;
}

function printVerdict(verdict: LivenessVerdict, argv: string[], issue: string) {
  const say = verdict.code === EXIT.ALIVE ? console.log : console.error;
  say(`${verdict.headline}${verdict.detail ? `\n  ${verdict.detail}` : ""}`);
  const silence = watchdogSilenceLine(hoursSincePreviousRun(gh, new Date()));
  if (silence) say(`  ${silence}`);
  if (verdict.code === EXIT.STOPPED && argv.includes("--post")) postOnce(issue, verdict);
}
