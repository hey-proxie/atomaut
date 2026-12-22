/**
 * Split out of `src/board-report.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: FLOW_DAYS, blockerTable, conflictMetricsSection, fleetHoursSection, lastGate, readyToClaimWaits, release, whatMerged. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { READY_LABEL } from "./project-vocabulary.ts";
import { MILESTONE, git, daysUntil } from "./board-data.ts";
import { claimsFromEvents } from "./claim-provenance.ts";

// ---- THE QUEUE'S FLOW, three readings and NO threshold (#2282) ----
//
// Nothing measured whether the queue was healthy, and the org argued from a filed-per-day figure with no
// closed-per-day beside it (107 filed against 78 closed reads as a crisis until the second number is on the
// table). These readings put the flow side by side so a ceiling on OPEN rows, if ever ruled, is ruled by
// `ceo` from two weeks of them. The report picks no number itself: nobody has evidence for one, and a cap
// chosen before the readings exist is the invented figure #1950's ruling warned against.
export const FLOW_DAYS = 14;

/** ONE FUNCTION PER SECTION, and not as a style preference.
 *
 * A comment-dense renderer runs to twice its code-line budget without that budget noticing:
 * `max-lines-per-function` sets `skipComments: true`, so it measures CODE lines while a board report is
 * mostly prose. This file's `render` reached 157 physical lines against a 90-line budget with `pnpm run lint`
 * green throughout, because the physical budget was then a test (`function-size.test.ts`). It is a lint rule
 * now, `local/max-physical-lines-per-function` (#908), and it is the budget that actually holds here.
 *
 * Each section takes the whole fact set and destructures only what it reads, so what a section depends on
 * is visible in its first line rather than inferred from its body.
 */
/** @param factSet @param {string[]} lines */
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

/** @param factSet @param {string[]} lines */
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

/** @param factSet @param {string[]} lines */
export function whatMerged(factSet: any, lines: string[]) {
  const { merges, unpushed, since } = factSet;
  lines.push("## What merged");
  lines.push(`**${merges.length}** merge${merges.length === 1 ? "" : "s"} to \`main\` since \`${since}\`, read `
    + "from `git log main --merges`, not from GitHub. **The window is stated because two correct counts "
    + "over different windows read as a disagreement** — measured on this report's first edition, where a "
    + "peer's 17 (since 09:00) and this script's 42 (since midnight) were both right.");
  lines.push("");
  // ALWAYS PRINTED, INCLUDING WHEN IT IS ZERO. A push state that appears only when it is interesting is
  // one the reader cannot tell from a check that did not run — the `unchecked is not clean` rule, on the
  // one number that decides whether anything read from GitHub's default branch is current.
  if (unpushed === null) {
    lines.push("**`origin/main` could not be compared** — no such ref in this checkout. Reported as unknown "
      + "rather than as zero: \"nothing is waiting to push\" and \"we could not ask\" are different answers.");
  } else if (unpushed === 0) {
    // THIS LINE MEANS LESS THAN IT DID, AND SAYS SO. It was written when the report ran from a laptop,
    // where local commits could genuinely sit ahead of `origin/main`. From a GitHub runner the comparison
    // is 0 by construction -- the runner has only what was pushed -- so a clean reading here is not
    // evidence that nothing is unpushed. It is evidence that the runner cannot tell. The rule that
    // replaces it is that all work is pushed; the dispatcher's own branch count is what would contradict
    // it, and if a branch is ever found unpushed this report says so rather than staying silent.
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

/** @param factSet @param {string[]} lines */
export function lastGate(factSet: any, lines: string[]) {
  const { latestGate, gateIsFresh } = factSet;
  // WHICH GATE, named (#429): `latestGate` is the newest CONFORMANCE result, not the newest entry of any kind.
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

/** @param factSet @param {string[]} lines */
export function fleetHoursSection(factSet: any, lines: string[]) {
  const { fleetHours } = factSet;
  lines.push("## Fleet hours");
  if (!fleetHours || fleetHours.status === "not instrumented") {
    lines.push("**not instrumented.** " + (fleetHours?.note ?? ""));
  } else if (!fleetHours.run || !fleetHours.runFinishedAt) {
    // A TOTAL WITH NO RUN BEHIND IT IS REFUSED, not printed with a caveat.
    //
    // "Fleet hours: 214" is a number whose whole meaning is which runs it summed, and this project's
    // record is precisely the failure of numbers that were correct about something other than the thing
    // being reported. So the report will not carry the figure at all until the entry names its source.
    // Refusing is cheaper than a footnote nobody reads, and it cannot be satisfied by remembering.
    // TWO REFUSALS, and the second is the harder case. A total with no `run` is a missing field, which
    // is visible. A total naming a run that has not FINISHED is a field that is filled and false — added
    // 2026-09-06 after a total named `a11y-job-capture.service` while it sat at 285 of 1,645, so the
    // number could not have come from the run it cited whatever else was true of it.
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

/** @param factSet @param {string[]} lines */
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
    // REFUSED RATHER THAN FOLDED IN: an uninspectable PR (no merge commit to read, a lookup failure) is
    // never silently counted as "no conflict" -- "no conflicts found" and "could not look" must not
    // print the same line.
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
 * Pure: for each `session:` claim that BEGAN inside the window, the time from the row's `ready` label to
 * that claim. The anchor is the latest `ready` label applied at or before the claim, and never earlier than
 * the end of the row's previous claim, so a row claimed, released and claimed again measures its second wait
 * from the release and not from the first `ready`. A claim with no `ready` event before it, or with no
 * recorded start, is COUNTED in `unmeasurable` and left out of the figures: "could not be timed" and "took
 * no time" must not share a value.
 * @param byNumber @param {number} sinceMs
 * @returns
 */
export function readyToClaimWaits(byNumber: Map<number, import("./claim-provenance.ts").LabelEvent[]>, sinceMs: number): { waitsMs: number[]; unmeasurable: number; } {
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
