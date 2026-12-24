/**
 * The sections of the report that state a figure read from the record: the last conformance gate, the fleet hours and the conflict metrics, each with its refusal when it cannot be read. They read nothing themselves; the figures come in through `factSet`.
 */
import type { conflictMetrics } from "../board/board-data.ts";

type Conflict = ReturnType<typeof conflictMetrics>;
type GateReading = { command: string; reportedBy: string; at: string; output: unknown };
type FleetReading = { status?: string; note?: string; total: string | number; run?: string; runFinishedAt?: string; reportedBy?: string; at?: string; method?: string };

export function lastGate(factSet: any, lines: string[]) {
  const { latestGate, gateIsFresh } = factSet;
  const staleNote = gateIsFresh ? "" : STALE_GATE_NOTE;
  lines.push("## Last conformance gate result (`rules-real-pages`)");
  if (latestGate) {
    lines.push(...gateLines(latestGate, staleNote));
  } else {
    lines.push(NOT_REPORTED_GATE);
  }
  lines.push("");
}

const STALE_GATE_NOTE = " — **STALE**, older than this report's freshness window, so it describes an "
  + "earlier state of the corpus and not necessarily the current one";

const NOT_REPORTED_GATE = "**Not reported.** No gate output has been recorded in `docs/board/reported/`. This report "
  + "does not read gates itself and must not: a checkout's `runs/` is only as fresh as its last sync "
  + "— one measured here was 89 hours old and answered cleanly having examined a corpus that no "
  + "longer existed.";

function gateLines(latestGate: GateReading, staleNote: string): string[] {
  return [
    `\`${latestGate.command}\` — run by **${latestGate.reportedBy}** at ${latestGate.at}${staleNote}.`,
    "",
    "```",
    String(latestGate.output).trimEnd(),
    "```",
  ];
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
    lines.push(refusedFleetHours(fleetHours));
  } else {
    lines.push(...measuredFleetHours(fleetHours));
  }
  lines.push("");
}

function refusedFleetHours(fleetHours: FleetReading): string {
  const missing = fleetHours.run
    ? "names a run with no `runFinishedAt`, so that run had not finished and the total cannot have come "
      + "from it"
    : "does not name the run it was computed from";
  return `**REFUSED — a fleet-hours total was recorded that ${missing}.** The entry reads `
    + `\`${fleetHours.total}\`, measured by ${fleetHours.reportedBy ?? "nobody named"}`
    + `${fleetHours.run ? `, citing \`${fleetHours.run}\`` : ""}. A total whose run is unstated or `
    + "unfinished cannot be checked, re-derived, or compared with the next edition, so it is not "
    + "printed. See `docs/board/reported/` for the shape.";
}

function measuredFleetHours(fleetHours: FleetReading): string[] {
  return [
    `**${fleetHours.total}**, computed from **${fleetHours.run}**, which finished `
      + `${fleetHours.runFinishedAt} — measured by ${fleetHours.reportedBy} at ${fleetHours.at}.`,
    "",
    `Method: ${fleetHours.method}`,
    "",
    "**This is capture OCCUPANCY**, not the fleet's cost. It excludes idle time between "
      + "dispatches, provisioning, reboots and power. A reader comparing it with an electricity bill is "
      + "comparing two different quantities.",
  ];
}

/**
 * An uninspectable PR is never counted as no conflict, because "no conflicts found" and "could not look" must not print the same line.
 * @param factSet the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function conflictMetricsSection(factSet: any, lines: string[]) {
  const { conflict, since } = factSet;
  lines.push("## Conflict metrics");
  lines.push(...conflictCounts(conflict, since));
  lines.push(...lifetimeLines(conflict.lifetimeMinutes), "");
  lines.push(...reconciliationLines(conflict.reconciliation), "");
  lines.push(...hotspotLines(conflict.hotspotFiles), "");
}

function conflictCounts(conflict: Conflict, since: string): string[] {
  return [
    `Since \`${since}\`. Method: ${conflict.method}`,
    "",
    `**${conflict.opened}** opened · **${conflict.merged}** merged · `
      + `**${conflict.closedUnmerged}** closed unmerged.`,
    "",
  ];
}

type Lifetime = Conflict["lifetimeMinutes"];

function lifetimeLines(lifetime: Lifetime): string[] {
  const { count, medianMinutes, p90Minutes } = lifetime;
  if (count === 0) return ["**Lifetime to merge: not measured** — no PR merged in this window."];
  return [`**Lifetime to merge** (${count} merged PR${count === 1 ? "" : "s"}): median `
    + `${medianMinutes?.toFixed(0)} min, p90 ${p90Minutes?.toFixed(0)} min.`];
}

function reconciliationLines(reconciliation: Conflict["reconciliation"]): string[] {
  const { neededReconciliation, of, unresolvable } = reconciliation;
  if (of === 0) return ["**Conflicts: not measured** — no PR merged in this window."];
  const lines = [`**${neededReconciliation} of ${of}** merged PRs needed to reconcile with a diverged `
    + "`main` (the closest signal git retains after the fact — see method above; this is not the "
    + "same claim as \"hit a textual conflict\"."];
  if (unresolvable > 0) {
    lines.push(`**${unresolvable}** of those merges could not be inspected (no readable merge commit) and `
      + "are excluded from both sides of that count, not folded into the zero.");
  }
  return lines;
}

function hotspotLines(hotspotFiles: Conflict["hotspotFiles"]): string[] {
  if (hotspotFiles.length === 0) return ["No file was touched by more than one PR in this window."];
  const lines = ["Most-touched files (by distinct PR, not by commit):", "", "| file | PRs |", "|---|---|"];
  for (const h of hotspotFiles) lines.push(`| \`${h.path}\` | ${h.prCount} |`);
  return lines;
}
