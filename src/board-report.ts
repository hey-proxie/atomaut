#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: generate the daily board report from GitHub and git, never from what an agent said
/**
 * NOTHING RUNS ON IMPORT: loading this file must run nothing, since `node -e "import(...)"` is the only real check that it still loads, and without the guard at the bottom that check would post a board edition as a side effect.
 * The guard at the bottom uses realpathSync because npm's `.bin` symlink makes a non-realpath'd comparison never match.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { READY_LABEL, BACKLOG_LABEL, SESSION_PREFIX } from "./project-vocabulary.ts";
import {
  REPO, MILESTONE, HOURS_MS, MINUTE_MS, MEDIAN, READ_SET,
  gh, git, issues, milestone, mergeState, misAuthored, reported, daysUntil, readSetIsNotMain, countable,
  conflictMetrics, readyRows} from "./board-data.ts";
import { editionDay, editionTitle, outsideBoardOn, scheduledRunFindsWorkDone } from "./board-discussion.ts";
import { liveToolVersion } from "./lib/tool-version.ts";
import { homeProjectDeclaration } from "./project-config.ts";
import { claimsFromEvents, labelEventsByIssue, parseEventLines } from "./claims/claim-provenance.ts";
import { rows } from "./plugins/rows.ts";

const argv = process.argv.slice(2);
const flag: (name: string) => string | undefined = (name): string | undefined => argv.find((a) => a.startsWith(`${name}=`))?.split("=").slice(1).join("=");

export const FLOW_DAYS = 14;
/** The listing's cap. A listing of exactly this many rows may be TRUNCATED, and is printed as a floor. */
export const FLOW_LIST_LIMIT = 1000;
const DAY_MS = 24 * HOURS_MS;
const YOUNG_DAYS = 2;
const AGING_DAYS = 7;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

/**
 * @param all the issues to filter
 * @param since the ISO time a close must be at or after
 */
const closedSince = (all: any[], since: string) => all.filter((i) => i.state === "CLOSED" && i.closedAt && Date.parse(i.closedAt) >= Date.parse(since));

/**
 * A row's name where two trackers' rows share one table: `agent-org#7` beside `#7`, because both trackers have a row 7.
 * @param key the tracker's key, empty for the home tracker
 * @param number the row's issue number
 */
export const trackerRowName = (key: string, number: number) => (key === "" ? `#${number}` : `${key}#${number}`);

/** The window a posted edition is looked for in. An edition is one comment per day, and 48 hours reaches back past London's midnight whatever hour the run is. */
const POSTED_LOOKBACK_MS = 48 * HOURS_MS;

/**
 * Generating and posting are separate acts, so a bad report can be read before it is posted. The already-posted check runs before anything is collected, because collecting is the slow part it exists to skip.
 */
function main() {
  refuseUnknownFlags(["--post", "--issue", "--since", "--allow-dirty-read-set"],
    { entry: import.meta.url, command: "pnpm run board:report" });
  const post = argv.includes("--post");
  const issueToPost = flag("--issue");
  const isEditionAlreadyPosted = post && issueToPost && scheduledRunFindsWorkDone({ on: outsideBoardOn() }) && editionPosted({ day: editionDay(), issue: issueToPost });
  if (isEditionAlreadyPosted) {
    process.stdout.write(`outside.board: the ${editionDay()} edition is already on issue ${issueToPost}; nothing posted\n`);
    return;
  }

  const since = flag("--since") ?? new Date(Date.now() - 24 * HOURS_MS).toISOString();
  const body = render(facts(since, `commits and closures since ${since}`));

  if (post) {
    const dirt = argv.includes("--allow-dirty-read-set") ? null : readSetIsNotMain();
    if (dirt) {
      console.error("REFUSING to post: the files this report reads out of the working tree are not "
        + "`main`'s, so the edition would quote something nobody has reviewed.\n\n" + dirt
        + "\n\nThe report was NOT posted and no partial edition was published. Commit and merge the read "
        + "set, or pass --allow-dirty-read-set, which posts and says so in the edition itself.\n"
        + "Read set: " + READ_SET.join(", "));
      process.exit(3);
    }
    const issue = flag("--issue");
    if (!issue) {
      console.error("--post needs --issue=<number>, the board-report issue to comment on. Refusing rather "
        + "than opening a new issue per report: a report per issue is how a board stops being read.");
      process.exit(2);
    }
    const published = argv.includes("--allow-dirty-read-set") && readSetIsNotMain()
      ? body + "\n\n---\n\n**Posted with `--allow-dirty-read-set`.** The files this edition reads out of "
        + "the working tree are not `main`'s, so the gate line and the fleet-hours line above may quote "
        + "something unreviewed. Stated here rather than left for a reader to discover."
      : body;
    rows().commentOnIssue({ repo: REPO, issue, body: published, run: gh });
    process.stdout.write(`posted to https://github.com/${REPO}/issues/${issue}\n`);
  } else {
    process.stdout.write(body + "\n");
  }
}

/**
 * Is the day's edition already a comment on the report issue? A failed read answers false: the post that follows uses the same API, so a GitHub that cannot be asked fails there, loudly.
 * A skip on a failed read would publish nothing and call it done.
 * @param given the day, the issue, the render instant and the git-host call
 * @param given.day the edition's day
 * @param given.issue the number of the report issue to look in
 * @param given.now the instant the lookback counts back from
 * @param given.run how the GitHub CLI is called
 */
export function editionPosted({ day, issue, now = new Date(), run = gh }: { day: string; issue: string; now?: Date; run?: (args: string[]) => string; }): boolean {
  const since = new Date(now.getTime() - POSTED_LOOKBACK_MS).toISOString();
  const title = `# ${editionTitle(day)}`;
  try {
    return rows().editionCommentCountOf({ repo: REPO, issue, since, title, run }) > 0;
  } catch {
    return false;
  }
}

/**
 * Each section is its own function because `local/max-physical-lines-per-function` budgets physical lines, and `max-lines-per-function` counts only code lines, which a prose-heavy report would let grow unchecked.
 * Each section takes the whole fact set and destructures only what it reads, so what a section depends on is visible in its first line.
 * @param factSet the facts `facts` gathers for the edition
 * @param now the instant the edition is titled for; its day is London's, from `editionDay`
 * @param readVersion answers the tool version line; injected so a test reads no git
 */
export function render(factSet: any, now: Date = new Date(), readVersion: () => string = () => readToolVersionLine()) {
  const { sinceLabel } = factSet;
  const lines = [];
  lines.push(`# Board report — ${editionDay(now)}`);
  lines.push("");
  lines.push(`Generated from GitHub and git by \`pnpm run board:report\`. Nothing here is taken from what an `
    + `agent said: issues and the milestone are read from the API, merges from \`git log main\`, and the `
    + `two figures neither can supply are quoted from \`docs/board/reported/\` with their measurer `
    + `named — or declared unreported. Window: ${sinceLabel}.`);
  lines.push("");
  lines.push(toolVersionParagraph(readVersion));
  lines.push("");
  release(factSet, lines);
  blockerTable(factSet, lines);
  issuesClosed(factSet, lines);
  whatMerged(factSet, lines);
  authorship(factSet, lines);
  lastGate(factSet, lines);
  fleetHoursSection(factSet, lines);
  conflictMetricsSection(factSet, lines);
  queue(factSet, lines);
  flow(factSet, lines);
  otherTrackerSections(factSet, lines);
  return lines.join("\n");
}

/**
 * @param factSet the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function release(factSet: any, lines: string[]) {
  const { ms } = factSet;
  lines.push("## Release");
  if (ms) {
    const daysOut = ms.due_on ? daysUntil(ms.due_on) : null;
    lines.push(`**${ms.title}** — due ${ms.due_on ? ms.due_on.slice(0, 10) : "no date set"}`
      + `${daysOut === null ? "" : ` (${daysOut} day${daysOut === 1 ? "" : "s"} out)`}, `
      + `**${ms.open_issues} open**, ${ms.closed_issues} closed.`);
    lines.push("");
    lines.push("Every move of that date is recorded on the milestone itself, naming what moved it and which "
      + "gate found it. If the date below has changed since the last report and the milestone carries no "
      + "reason, that is the defect — not the slip.");
  } else {
    lines.push(`No milestone titled \`${MILESTONE}\` exists. That is a tracker fault, not a schedule one.`);
  }
  lines.push("");
}

/**
 * @param factSet the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function blockerTable(factSet: any, lines: string[]) {
  const { blockers } = factSet;
  lines.push("## Blockers");
  if (blockers.length === 0) {
    lines.push("None open on the milestone.");
  } else {
    lines.push("| # | blocker | found by |");
    lines.push("|---|---|---|");
    for (const blocker of blockers) {
      const by = blocker.labelNames.includes("gate-found") ? "a gate" : "inspection";
      lines.push(`| [#${blocker.number}](${blocker.url}) | ${blocker.title.replace(/\|/g, "\\|")} | ${by} |`);
    }
  }
  lines.push("");
}

/**
 * @param factSet the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function issuesClosed(factSet: any, lines: string[]) {
  const { merges, closed } = factSet;
  lines.push("## Issues closed");
  if (closed.length === 0) {
    lines.push(`None in this window. **That is a fact about the window, not about the work** — `
      + `${merges.length} merge${merges.length === 1 ? "" : "s"} landed in it.`);
  } else {
    for (const c of closed) lines.push(`- [#${c.number}](${c.url}) ${c.title}`);
  }
  lines.push("");
}

/**
 * The push state is always printed, including when it is zero, because a state that shows only when it is interesting cannot be told from a check that did not run.
 * A zero is 0 by construction on a GitHub runner, which has only what was pushed, so it shows the runner cannot tell whether anything is unpushed. The rule that replaces it is that all work is pushed, and the dispatcher's branch count is what would contradict it.
 * @param factSet the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function whatMerged(factSet: any, lines: string[]) {
  const { merges, unpushed, since } = factSet;
  lines.push("## What merged");
  lines.push(`**${merges.length}** merge${merges.length === 1 ? "" : "s"} to \`main\` since \`${since}\`, read `
    + "from `git log main --merges`, not from GitHub. **The window is stated because two correct counts "
    + "over different windows read as a disagreement** — measured on this report's first edition, where a "
    + "peer's 17 (since 09:00) and this script's 42 (since midnight) were both right.");
  lines.push("");
  if (unpushed === null) {
    lines.push("**`origin/main` could not be compared** — no such ref in this checkout. Reported as unknown "
      + "rather than as zero: \"nothing is waiting to push\" and \"we could not ask\" are different answers.");
  } else if (unpushed === 0) {
    lines.push("All work is on GitHub: `main` and `origin/main` are level "
      + `(\`${git(["rev-parse", "--short", "main"])}\`), checked. **This report cannot itself detect an `
      + "unpushed local branch** — it runs from GitHub, which has only what was pushed — so this line "
      + "records the rule rather than proving it. A branch found unpushed by the dispatcher's count "
      + "appears here as an exception.");
  } else {
    lines.push(`**${unpushed} commit${unpushed === 1 ? "" : "s"} are on local \`main\` and not on `
      + `\`origin/main\`.** A flat \`origin/main\` on GitHub is therefore a HOLD, not a stall — anything `
      + "read from GitHub's default branch today is behind the work.");
  }
  lines.push("");
}

/**
 * @param factSet the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function authorship(factSet: any, lines: string[]) {
  const { strays } = factSet;
  if (strays.length > 0) {
    lines.push("## Commit authorship — a known defect, not a discovery");
    lines.push(`${strays.length} commit${strays.length === 1 ? "" : "s"} in this window are authored by an `
      + `address that is not the repository owner's: ${[...new Set(strays.map((s: any) => s.email))].join(", ")}.`);
    lines.push("");
    lines.push("Cause, measured: a test spawned git with `cwd: tmpdir` but no sanitised `env`, and under the "
      + "pre-push hook `GIT_DIR` beats `cwd`, so it wrote its identity into the real config. **cwd is not "
      + "isolation for a git subprocess.** Decision on record: history stays — no force-push while agents "
      + "hold branches off `main`. Tracked as an issue; the fix that matters is the discovery test over "
      + "every git-shelling test, not the config unset.");
    lines.push("");
  }
}

/**
 * `latestGate` is the newest conformance result, not the newest gate entry of any kind.
 * @param factSet the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function lastGate(factSet: any, lines: string[]) {
  const { latestGate, gateIsFresh } = factSet;
  lines.push("## Last conformance gate result (`rules-real-pages`)");
  if (latestGate) {
    lines.push(`\`${latestGate.command}\` — run by **${latestGate.reportedBy}** at ${latestGate.at}`
      + `${gateIsFresh ? "" : " — **STALE**, older than this report's freshness window, so it describes an "
        + "earlier state of the corpus and not necessarily the current one"}.`);
    lines.push("");
    lines.push("```");
    lines.push(String(latestGate.output).trimEnd());
    lines.push("```");
  } else {
    lines.push("**Not reported.** No gate output has been recorded in `docs/board/reported/`. This report "
      + "does not read gates itself and must not: a checkout's `runs/` is only as fresh as its last sync "
      + "— one measured here was 89 hours old and answered cleanly having examined a corpus that no "
      + "longer existed.");
  }
  lines.push("");
}

/**
 * A fleet-hours total with no run behind it is refused, not printed with a caveat, since a number is only meaningful with the runs it summed.
 * A total naming a run that has not finished is refused too, because that number cannot have come from the run it cites.
 * @param factSet the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function fleetHoursSection(factSet: any, lines: string[]) {
  const { fleetHours } = factSet;
  lines.push("## Fleet hours");
  if (!fleetHours || fleetHours.status === "not instrumented") {
    lines.push("**not instrumented.** " + (fleetHours?.note ?? ""));
  } else if (!fleetHours.run || !fleetHours.runFinishedAt) {
    const missing = fleetHours.run
      ? "names a run with no `runFinishedAt`, so that run had not finished and the total cannot have come "
        + "from it"
      : "does not name the run it was computed from";
    lines.push(`**REFUSED — a fleet-hours total was recorded that ${missing}.** The entry reads `
      + `\`${fleetHours.total}\`, measured by ${fleetHours.reportedBy ?? "nobody named"}`
      + `${fleetHours.run ? `, citing \`${fleetHours.run}\`` : ""}. A total whose run is unstated or `
      + "unfinished cannot be checked, re-derived, or compared with the next edition, so it is not "
      + "printed. See `docs/board/reported/` for the shape.");
  } else {
    lines.push(`**${fleetHours.total}**, computed from **${fleetHours.run}**, which finished `
      + `${fleetHours.runFinishedAt} — measured by ${fleetHours.reportedBy} at ${fleetHours.at}.`);
    lines.push("");
    lines.push(`Method: ${fleetHours.method}`);
    lines.push("");
    lines.push("**This is capture OCCUPANCY**, not the fleet's cost. It excludes idle time between "
      + "dispatches, provisioning, reboots and power. A reader comparing it with an electricity bill is "
      + "comparing two different quantities.");
  }
  lines.push("");
}

/**
 * An uninspectable PR is never counted as no conflict, because "no conflicts found" and "could not look" must not print the same line.
 * @param factSet the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function conflictMetricsSection(factSet: any, lines: string[]) {
  const { conflict, since } = factSet;
  lines.push("## Conflict metrics");
  lines.push(`Since \`${since}\`. Method: ${conflict.method}`);
  lines.push("");
  lines.push(`**${conflict.opened}** opened · **${conflict.merged}** merged · `
    + `**${conflict.closedUnmerged}** closed unmerged.`);
  lines.push("");
  const { count, medianMinutes, p90Minutes } = conflict.lifetimeMinutes;
  if (count === 0) {
    lines.push("**Lifetime to merge: not measured** — no PR merged in this window.");
  } else {
    lines.push(`**Lifetime to merge** (${count} merged PR${count === 1 ? "" : "s"}): median `
      + `${medianMinutes.toFixed(0)} min, p90 ${p90Minutes.toFixed(0)} min.`);
  }
  lines.push("");
  const { neededReconciliation, of, unresolvable } = conflict.reconciliation;
  if (of === 0) {
    lines.push("**Conflicts: not measured** — no PR merged in this window.");
  } else {
    lines.push(`**${neededReconciliation} of ${of}** merged PRs needed to reconcile with a diverged `
      + `\`main\` (the closest signal git retains after the fact — see method above; this is not the `
      + "same claim as \"hit a textual conflict\").");
    if (unresolvable > 0) {
      lines.push(`**${unresolvable}** of those merges could not be inspected (no readable merge commit) and `
        + "are excluded from both sides of that count, not folded into the zero.");
    }
  }
  lines.push("");
  if (conflict.hotspotFiles.length === 0) {
    lines.push("No file was touched by more than one PR in this window.");
  } else {
    lines.push("Most-touched files (by distinct PR, not by commit):");
    lines.push("");
    lines.push("| file | PRs |");
    lines.push("|---|---|");
    for (const h of conflict.hotspotFiles) lines.push(`| \`${h.path}\` | ${h.prCount} |`);
  }
  lines.push("");
}

/**
 * @param factSet the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function queue(factSet: any, lines: string[]) {
  const { open, ready, awaiting } = factSet;
  lines.push("## Queue");
  lines.push(`**Ready ${ready.length}** · **Awaiting merge ${awaiting.length}** · **Open ${open.length}**`);
  if (ready.length === 0) {
    lines.push("");
    lines.push("An empty Ready column is a legitimate end state, not a broken filter — the other columns "
      + `still hold ${open.length - ready.length} row(s), which is what tells the two apart.`);
  }
}

/**
 * The report picks no number itself: nobody has evidence for one, and a cap chosen before the readings exist is an invented figure.
 * @param factSet the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function flow(factSet: any, lines: string[]) {
  lines.push("");
  lines.push("## Queue flow");
  lines.push("**This report sets no threshold and proposes no ceiling.** It prints three readings so a ceiling on "
    + "open rows, if one is ever ruled, is ruled by `ceo` from two weeks of them and not from a feeling.");
  lines.push("");
  flowPerDay(factSet, lines);
  flowLatency(factSet, lines);
  flowAges(factSet, lines);
}

/**
 * @param factSet the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function flowAges(factSet: any, lines: string[]) {
  const { ages, now } = factSet.flow;
  lines.push(`### Age of open rows — from \`createdAt\` to ${new Date(now).toISOString()}`);
  lines.push("Meta rows excluded, as in the Queue section, so the three groups sum to its **Open** count.");
  if (factSet.flow.capped) {
    lines.push("**The listing is at its cap, so an open row older than its oldest row is missed: every count here, "
      + `and the over-${AGING_DAYS}-days column most of all, is a FLOOR.**`);
  }
  lines.push("");
  lines.push(`| group | under ${YOUNG_DAYS} days | ${YOUNG_DAYS} to ${AGING_DAYS} days | over ${AGING_DAYS} days |`);
  lines.push("|---|---|---|---|");
  for (const [name, a] of Object.entries(ages) as [string, any][]) lines.push(`| ${name} | ${a.young} | ${a.aging} | ${a.old} |`);
  lines.push("");
}

/**
 * @param factSet the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function flowLatency(factSet: any, lines: string[]) {
  const { latency, capped } = factSet.flow;
  lines.push(`### Ready-to-claim latency — claims that began in the last ${FLOW_DAYS} days`);
  if (latency.status === "unread") {
    lines.push(`**Not read: ${latency.reason}.** Reported as unread rather than as no claims: "could not ask" `
      + "and \"nobody claimed\" are different answers.");
  } else if (latency.waitsMs.length === 0) {
    lines.push(latency.unmeasurable === 0
      ? "**No claims in the window**, so there is no latency to report — not a latency of zero."
      : `**No claim in the window could be timed** (${latency.unmeasurable} began, none with a \`${READY_LABEL}\` event `
        + "before it), so there is no latency to report — not a latency of zero.");
  } else {
    const sorted = [...latency.waitsMs].sort((a, b) => a - b);
    const median = nearestRank(sorted, MEDIAN);
    lines.push(`**${sorted.length}** claim${sorted.length === 1 ? "" : "s"}: median **${duration(median)}**, `
      + `worst **${duration(sorted[sorted.length - 1])}**. Read from the repository's whole label-event log `
      + `(paginated, not a sample): the time from a row's latest \`${READY_LABEL}\` label to the \`${SESSION_PREFIX}\` label that `
      + `claimed it. ${latency.unmeasurable} claim${latency.unmeasurable === 1 ? "" : "s"} in the window `
      + `had no \`${READY_LABEL}\` event before them or no recorded start, and are left out of these figures, not counted as zero.`);
  }
  if (capped && latency.status === "read") {
    lines.push("**The row listing is at its cap, so a claim on a row older than the listing is also missed: the "
      + "counts are floors.**");
  }
  lines.push("");
}

/**
 * @param sortedAscending the values, smallest first
 * @param fraction the rank wanted, from 0 to 1
 */
function nearestRank(sortedAscending: number[], fraction: number) {
  const index = Math.min(sortedAscending.length - 1, Math.max(0, Math.ceil(fraction * sortedAscending.length) - 1));
  return sortedAscending[index];
}

function duration(ms: number) {
  const minutes = ms / MINUTE_MS;
  if (minutes < MINUTES_PER_HOUR) return `${Math.round(minutes)} min`;
  const hours = minutes / MINUTES_PER_HOUR;
  return hours < HOURS_PER_DAY * 2 ? `${hours.toFixed(1)} h` : `${(hours / HOURS_PER_DAY).toFixed(1)} d`;
}

/**
 * @param factSet the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function flowPerDay(factSet: any, lines: string[]) {
  const { perDay, listed, capped, source } = factSet.flow;
  const total: (k: "filed" | "closed") => number = (k): number => perDay.reduce((n: number, x: any) => n + x[k], 0);
  lines.push(`### Filed and closed per day — last ${FLOW_DAYS} London days, today partial`);
  lines.push(`Read from ${source}, which returned **${listed}** rows. `
    + (capped ? capNote(factSet.flow) : "That listing is complete, so neither column is a floor for that reason.")
    + " **Closed counts every close** (sweeps and not-planned included) by each row's latest `closedAt`, "
    + "so it is not engineer throughput.");
  lines.push("");
  lines.push("| day (London) | filed | closed | net |");
  lines.push("|---|---|---|---|");
  for (const { day, filed, closed } of perDay) lines.push(`| ${day} | ${filed} | ${closed} | ${filed - closed >= 0 ? "+" : ""}${filed - closed} |`);
  lines.push(`| **total** | **${total("filed")}** | **${total("closed")}** | **${total("filed") - total("closed")}** |`);
  lines.push("");
}

/**
 * A listing at its cap loses CLOSED rows before FILED ones: it is ordered by creation, so FILED is complete whenever it reaches back past the window's first day, but a row created before its oldest and closed inside the window is missed.
 * @param given the listing's oldest row and the per-day counts
 * @param given.oldestListed the creation time of the oldest row listed, or null
 * @param given.perDay the filed and closed count of each day of the window
 */
function capNote({ oldestListed, perDay }: { oldestListed: string | null; perDay: { day: string; }[]; }) {
  const reaches = oldestListed !== null && (londonDay(oldestListed) ?? "") < perDay[0].day;
  return "**That is AT the cap, so the listing may be truncated.** "
    + (reaches
      ? `**Filed is complete** (the listing reaches back to a row created ${oldestListed}, before the window's `
        + "first day) and **CLOSED IS A FLOOR** (a row created before that and closed inside the window is missed)."
      : `**BOTH columns are FLOORS** (the listing reaches back only to a row created ${oldestListed}, inside `
        + "the window).");
}

/**
 * The day is LONDON's, from `editionDay`, like the edition's own title: a second zone here is the split that guard exists to stop.
 * @param iso the ISO time to take the day of, if there is one
 * @returns the London day, or null when there is no time
 */
function londonDay(iso: string | null | undefined): string | null {
  return iso ? editionDay(new Date(Date.parse(iso))) : null;
}

/**
 * Rows carry the key form so a row 7 here is not the home tracker's. The queue flow and the milestone are the home tracker's alone: the flow reads that repository's label-event log, and a second tracker has no `v1` milestone to be late against.
 * @param factSet the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function otherTrackerSections(factSet: any, lines: string[]) {
  for (const tracker of factSet.otherTrackers ?? []) {
    lines.push("");
    lines.push(`## Tracker${tracker.key === "" ? "" : ` \`${tracker.key}\``} (${tracker.repo})`);
    if (tracker.unread !== undefined) {
      lines.push(`**NOT READ** — ${tracker.unread}. The rows of \`${tracker.repo}\` are absent from this edition, which is not the same as there being none.`);
      continue;
    }
    lines.push(`**Ready ${tracker.ready.length}** · **Open ${tracker.open.length}** · **Closed in this window ${tracker.closed.length}**`);
    const link = (r: any) => `- [${trackerRowName(tracker.key, r.number)}](${r.url}) ${r.title}`;
    if (tracker.ready.length > 0) lines.push("", "Ready:", ...tracker.ready.map(link));
    if (tracker.closed.length > 0) lines.push("", "Closed:", ...tracker.closed.map(link));
  }
}

/**
 * The line a reader finds under the header to say which atomaut made this report. It calls `liveToolVersion` rather than spelling out which tag is live, because a second spelling could disagree with it.
 * A tool checkout at no release tag cannot name a version, so the report says so with the cause rather than print a guess or a blank.
 * @param run the git call in the tool checkout; `liveToolVersion` supplies its own when left out, and the test injects one
 * @returns `atomaut vX.Y.Z`
 */
export function readToolVersionLine(run?: (args: string[]) => string): string {
  const tag = liveToolVersion(run);
  if (tag === null) throw new Error("no release tag points at the tool checkout's HEAD");
  return `atomaut ${tag}`;
}

/**
 * @param readVersion answers the version line, or throws, or answers nothing, when it cannot
 * @returns the version line, or a line saying why it was not read
 */
function toolVersionParagraph(readVersion: () => string): string {
  try {
    const line = readVersion()?.trim();
    if (line) return line;
    throw new Error("the version reader answered nothing");
  } catch (err) {
    return `atomaut version not read: ${String((err as any)?.message ?? err).split("\n")[0]}`;
  }
}

/**
 * Everything the sections read, gathered once. Every figure is read from GitHub or git here, never from what an agent reported, because a figure read from the wrong place is true of something else.
 * Meta rows are containers, not work, so the open rows exclude them.
 * @param since the ISO time the window starts at
 * @param sinceLabel the window's start, as the report words it
 */
function facts(since: string, sinceLabel: string) {
  const all = issues();
  const ms = milestone();
  const { merges, unpushed } = mergeState(since);
  const strays = misAuthored(since);
  const { latestGate, gateIsFresh, fleetHours } = reported();
  const conflict = conflictMetrics(since);

  const closed = closedSince(all, since);
  const open = countable(all.filter((i: any) => i.state === "OPEN"));
  const blockers = open.filter((i: any) => i.milestone?.title === MILESTONE);
  const ready = readyRows(open);
  const awaiting = open.filter((i: any) => i.labelNames.includes("awaiting-merge"));

  return { since, sinceLabel, all, ms, merges, unpushed, strays, latestGate, gateIsFresh,
    fleetHours, closed, open, blockers, ready, awaiting, conflict, flow: readFlow(Date.now()),
    otherTrackers: readOtherTrackers({ trackers: homeProjectDeclaration().tracker, since }) };
}

/**
 * A tracker whose repository is `REPO` is skipped here, so no tracker is read twice: `facts()` reads the home tracker with the rest of the edition.
 * A read that fails is `unread`, naming that tracker and its cause, and the other trackers' rows are still returned, since a refused tracker is never an empty one.
 * @param given the declared trackers, the window's start and the git-host call
 * @param given.trackers the declared trackers, each with its key and repository
 * @param given.since the ISO time closed rows must be at or after
 * @param given.run how the GitHub CLI is run; the default calls `gh`
 */
export function readOtherTrackers({ trackers, since, run = gh }:{ trackers: readonly { key: string; repo: string; }[]; since: string; run?: (args: string[]) => string; }): { key: string; repo: string; open?: any[]; ready?: any[]; closed?: any[]; unread?: string; }[] {
  return trackers.filter((tracker) => tracker.repo !== REPO).map(({ key, repo }) => {
    try {
      const all = issues({ run, repo });
      const open = countable(all.filter((i: any) => i.state === "OPEN"));
      return { key, repo, open, ready: readyRows(open), closed: closedSince(all, since) };
    } catch (cause) {
      return { key, repo, unread: (cause as Error).message.split("\n")[0] };
    }
  });
}

/**
 * `gh issue list` cannot page, and past 1000 issues it drops the oldest rows, which are the open ones the age reading counts, so the open rows and the window's rows are read separately.
 * The window's rows come from REST, which leaves pull requests out where `issues` would return them. An unreadable label-event log is recorded in the edition, never swallowed, because the other two readings do not depend on it.
 * @param now the instant the window counts back from, in milliseconds
 */
function readFlow(now: number) {
  const shape = "number,state,createdAt,closedAt,labels";
  const openRows = rows().rowsListedIn({ repo: REPO, state: "open", limit: FLOW_LIST_LIMIT, fields: shape, run: gh });
  const since = new Date(now - (FLOW_DAYS + 1) * DAY_MS).toISOString();
  const windowRows = jsonLines(rows().windowRowsTextOf({ repo: REPO, since, run: gh }));
  const read = { rows: mergeFlowRows(openRows, windowRows), capped: openRows.length >= FLOW_LIST_LIMIT,
    source: `every open issue (\`gh issue list --state open --limit ${FLOW_LIST_LIMIT}\`) plus every issue updated since ${since} (paged REST, not capped)` };
  try {
    const raw = rows().labelEventLogTextOf({ repo: REPO, run: gh });
    return flowReadings({ ...read, events: labelEventsByIssue(parseEventLines(raw)), now });
  } catch (cause) {
    return flowReadings({ ...read, events: null, eventsError: `the label-event log could not be read (${(cause as Error).message.split("\n")[0]})`, now });
  }
}

/**
 * Pure: the union of the open rows and the rows touched in the window, one entry per issue.
 * @template {{ number: number }} Row
 * @param openRows the rows of every open issue
 * @param windowRows the rows updated since the window's start
 */
export function mergeFlowRows<Row extends { number: number }>(openRows: Row[], windowRows: Row[]) {
  return [...new Map([...windowRows, ...openRows].map((r) => [r.number, r])).values()];
}

/** @param raw one JSON object per line, as `--paginate` with a `--jq` that emits objects prints them */
function jsonLines(raw: string) {
  return raw.split("\n").filter((line) => line.trim().length > 0).map((line) => JSON.parse(line));
}

/**
 * A null `events` is reported as unread, never as an empty history, since the log could not be read.
 * `source` and `capped` come from a reader that knows how it read: `readFlow` pages, so it is not capped. The log covers pull requests too, so it is cut to the rows in the issue listing, the only rows ever claimed.
 * @param given the rows and how they were read
 * @param given.rows the issue rows, open and closed
 * @param given.listLimit the cap the listing was taken with
 * @param given.source what the rows were read from, for the edition to say
 * @param given.capped whether the listing hit its cap
 * @param given.events the label events by issue number, or null when the log was not read
 * @param given.eventsError why the event log was not read, when it was not
 * @param given.now the instant the windows count back from, in milliseconds
 */
export function flowReadings({ rows, listLimit = FLOW_LIST_LIMIT, source, capped = rows.length >= listLimit, events, eventsError, now }: { rows: any[]; listLimit?: number; source?: string; capped?: boolean; events: Map<number, any[]> | null; eventsError?: string; now: number; }) {
  const sinceMs = now - FLOW_DAYS * DAY_MS;
  const open = rows.filter((r) => r.state === "OPEN")
    .map((r) => ({ ...r, labelNames: r.labelNames ?? r.labels.map((label: any) => label.name) }));
  const perDay = filedAndClosedPerDay(rows, now);
  const issueNumbers = new Set(rows.map((r) => r.number));
  const rowEvents = events && new Map([...events].filter(([n]) => issueNumbers.has(n)));
  const latency = rowEvents === null
    ? { status: ("unread" as const), reason: eventsError ?? "the event log was not read" }
    : { status: ("read" as const), ...readyToClaimWaits(rowEvents, sinceMs) };
  const oldestListed = rows.map((r) => r.createdAt).filter(Boolean).sort()[0] ?? null;
  return { now, listed: rows.length, capped, listLimit, oldestListed, perDay, latency,
    source: source ?? `\`gh issue list --state all --limit ${listLimit}\``, ages: openRowAges(countable(open), now) };
}

/**
 * Filed and closed per London day over the last `FLOW_DAYS` days, today included and partial. A row counts as closed on the day of its LATEST close, sweeps and not-planned included, so closed is not engineer throughput.
 * @param rows the issue rows, with their creation and close times
 * @param now the instant the last day is counted back from, in milliseconds
 */
export function filedAndClosedPerDay(rows: { createdAt?: string; closedAt?: string | null; state: string; }[], now: number): { day: string; filed: number; closed: number; }[] {
  const days = lastDays(now).map((day) => ({ day, filed: 0, closed: 0 }));
  const byDay = new Map(days.map((d) => [d.day, d]));
  for (const row of rows) {
    const filed = byDay.get(londonDay(row.createdAt) ?? "");
    if (filed) filed.filed += 1;
    const closed = row.state === "CLOSED" ? byDay.get(londonDay(row.closedAt) ?? "") : undefined;
    if (closed) closed.closed += 1;
  }
  return days;
}

/**
 * The last `FLOW_DAYS` London days, oldest first. It steps back in half-days and drops repeats, because a 23-hour day (spring forward) can be skipped whole by a 24-hour step.
 * @param now the instant the last day is counted back from, in milliseconds
 */
function lastDays(now: number): string[] {
  const days: string[] = [];
  for (let step = 0; days.length < FLOW_DAYS; step += 1) {
    const day = editionDay(new Date(now - step * (DAY_MS / 2)));
    if (!days.includes(day)) days.unshift(day);
  }
  return days;
}

/**
 * Each claim that began inside the window is timed from the row's latest `ready` label at or before the claim, and never from before the end of the row's previous claim, so a re-claimed row measures from its release.
 * A claim with no `ready` event before it, or no recorded start, is counted in `unmeasurable` and left out, since "could not be timed" and "took no time" must not share a value.
 * @param byNumber the label events of each issue, by issue number
 * @param sinceMs the instant the window starts, in milliseconds
 */
export function readyToClaimWaits(byNumber: Map<number, import("./claims/claim-provenance.ts").LabelEvent[]>, sinceMs: number): { waitsMs: number[]; unmeasurable: number; } {
  const waitsMs: number[] = [];
  let unmeasurable = 0;
  for (const events of byNumber.values()) {
    const readyAt = events.filter((e) => e.event === "labeled" && e.label === READY_LABEL)
      .map((e) => Date.parse(e.at)).sort((a, b) => a - b);
    const claims = claimsFromEvents(events);
    claims.forEach((claim, position) => {
      const from = claim.from ? Date.parse(claim.from) : NaN;
      if (Number.isNaN(from)) {
        if (claim.to && Date.parse(claim.to) >= sinceMs) unmeasurable += 1;
        return;
      }
      if (from < sinceMs) return;
      const priorEnds = claims.slice(0, position).map((c) => (c.to ? Date.parse(c.to) : NaN)).filter((t) => t <= from);
      const anchor = Math.max(-Infinity, ...readyAt.filter((t) => t <= from), ...priorEnds);
      if (anchor === -Infinity) unmeasurable += 1;
      else waitsMs.push(from - anchor);
    });
  }
  return { waitsMs, unmeasurable };
}

/**
 * Age of each open row in buckets, split ready / backlog / everything else so the three sum to the open count the Queue section prints.
 * @param open the open rows, with their creation time and label names
 * @param now the instant ages are counted to, in milliseconds
 */
export function openRowAges(open: { createdAt?: string; labelNames: string[]; }[], now: number) {
  const empty = () => ({ young: 0, aging: 0, old: 0 });
  const split = { ready: empty(), backlog: empty(), other: empty() };
  for (const row of open) {
    const ageDays = (now - Date.parse(row.createdAt ?? "")) / DAY_MS;
    const group = row.labelNames.includes(READY_LABEL) ? split.ready
      : row.labelNames.includes(BACKLOG_LABEL) ? split.backlog : split.other;
    if (ageDays < YOUNG_DAYS) group.young += 1;
    else if (ageDays <= AGING_DAYS) group.aging += 1;
    else group.old += 1;
  }
  return split;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();