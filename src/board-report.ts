#!/usr/bin/env node
// @ts-check
// command: generate the daily board report from GitHub and git, never from what an agent said
// The daily board report, GENERATED FROM GITHUB AND GIT — never from what an agent said.
//
// The rule this file exists to enforce, and the reason it is a script rather than a habit: a report
// assembled by hand from peer messages is a report of CLAIMS. This project's own record is a catalogue of
// correct values read from the wrong place — a journal window spanning two runs, a progress file
// describing a FINISHED run while a new one was a minute old, a commit message quoted while the artefact
// was on disk. Every one of those was true of something; none was true of the thing being reported.
//
// This is the DAILY edition, and it is the data trail. The weekly document the board actually reads is
// `board-document.ts`, which shares this one's data layer rather than re-deriving it.
//
// NOTHING RUNS ON IMPORT: `node -e "import(...)"` is the only real check that an .mjs file still
// loads, and without the guard at the bottom that check would post a board edition as a side effect.
// realpathSync'd because npm's `.bin` symlink makes a non-realpath'd comparison never match.
//
// It writes to stdout by default. `--post` publishes it as a comment on the board-report issue, so the
// generating and the publishing are separate acts and a bad report can be seen before it is posted.
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { READY_LABEL, BACKLOG_LABEL, SESSION_PREFIX } from "./project-vocabulary.ts";
import {
  REPO, MILESTONE, HOURS_MS, MINUTE_MS, MEDIAN, READ_SET, gh, issues, milestone, mergeState,
  misAuthored, reported, readSetIsNotMain, countable, conflictMetrics, readyRows,
} from "./board-data.ts";
import { editionDay, editionTitle, outsideBoardOn, scheduledRunFindsWorkDone } from "./board-discussion.ts";
import { liveToolVersion } from "./lib/tool-version.ts";
import { homeProjectDeclaration } from "./project-config.ts";
import { labelEventsByIssue, parseEventLines } from "./claim-provenance.ts";
import { rows } from "./plugins/rows.ts";
import { FLOW_DAYS, blockerTable, conflictMetricsSection, fleetHoursSection, lastGate, readyToClaimWaits, release, whatMerged } from "./board-report-reading.ts";
export { FLOW_DAYS, blockerTable, conflictMetricsSection, fleetHoursSection, lastGate, readyToClaimWaits, release, whatMerged } from "./board-report-reading.ts";

const argv = process.argv.slice(2);
const flag: (name: string) => string | undefined = (name): string | undefined => argv.find((a) => a.startsWith(`${name}=`))?.split("=").slice(1).join("=");

/** The listing's cap. A listing of exactly this many rows may be TRUNCATED, and is printed as a floor. */
export const FLOW_LIST_LIMIT = 1000;
const DAY_MS = 24 * HOURS_MS;
const YOUNG_DAYS = 2;
const AGING_DAYS = 7;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

/** @param all @param {string} since */
const closedSince = (all: any[], since: string) => all.filter((i) => i.state === "CLOSED" && i.closedAt && Date.parse(i.closedAt) >= Date.parse(since));

/** A row's name where two trackers' rows share one table: `agent-org#7` beside `#7`, because both trackers have a row 7 (#4080). @param {string} key @param {number} number */
export const trackerRowName = (key: string, number: number) => (key === "" ? `#${number}` : `${key}#${number}`);

/** The window a posted edition is looked for in. An edition is one comment per day, and 48 hours reaches back past London's midnight whatever hour the run is. */
const POSTED_LOOKBACK_MS = 48 * HOURS_MS;

function main() {
  refuseUnknownFlags(["--post", "--issue", "--since", "--allow-dirty-read-set"],
    { entry: import.meta.url, command: "pnpm run board:report" });
  const post = argv.includes("--post");
  // THE SECOND ACTOR DOES NOTHING (agent-org#1574, behind `outside.board`): before anything is collected, because collecting is the minute this skip exists to save.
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
 * Is the date's edition already a comment on the report issue? It is the comment whose first line is the title `render` writes (`# Board report — <day>`). A failed read answers false:
 * the post that follows is the same API, so a GitHub that cannot be asked fails there, loudly, and a skip on a failed read would publish nothing and call it done.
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
 * @param factSet the factSet value
 * @param [now] the render instant: the title's day is London's, from editionDay (#1442)
 * @param [readVersion] the tool version line (#3468); injected so a test reads no git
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

/** @param factSet @param {string[]} lines */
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

/** @param factSet @param {string[]} lines */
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

/** @param factSet @param {string[]} lines */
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

/** @param factSet @param {string[]} lines */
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

/** @param factSet @param {string[]} lines */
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

/** @param factSet @param {string[]} lines */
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

/** @param sortedAscending @param {number} fraction 0..1 */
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

/** @param factSet @param {string[]} lines */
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

/** What a listing AT its cap does and does not lose. FILED is complete whenever the listing reaches back past
 * the window's first day, because it is ordered by creation; CLOSED is not, since a row created before the
 * listing's oldest and closed inside the window is missed.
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

/** The day is LONDON's, from `editionDay`, like the edition's own title (#1302): a second zone here is the
 * split that guard exists to stop. @param {string | null | undefined} iso @returns {string | null} */
function londonDay(iso: string | null | undefined): string | null {
  return iso ? editionDay(new Date(Date.parse(iso))) : null;
}

/**
 * One section per tracker beyond the home one (#4080), after the home queue and its flow. Rows carry the key form so a row 7 here is not the home tracker's. The queue flow
 * and the milestone are the home tracker's alone: the flow reads that repository's label-event log, and a second tracker has no `v1` milestone to be late against.
 * @param factSet @param {string[]} lines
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
 * The line a reader finds under the header to say which atomaut made this report (#3468, of #3443): the host runs ONE version and a reading says which.
 * It calls `liveToolVersion` and does not re-spell "which tag is live", because a second spelling is the two-versions defect #3443 closes. A tool checkout at
 * no release tag cannot name a version, and the report says so with the cause rather than print a guess or leave a blank a reader takes for "unversioned".
 * @param [run] git in the tool checkout (`liveToolVersion`'s own default when left out); injected by the test
 * @returns `atomaut vX.Y.Z`
 */
export function readToolVersionLine(run?: (args: string[]) => string): string {
  const tag = liveToolVersion(run);
  if (tag === null) throw new Error("no release tag points at the tool checkout's HEAD");
  return `atomaut ${tag}`;
}

/** @param readVersion answers the line, or throws (or answers nothing) when it cannot @returns {string} */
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
 * Everything the sections read, gathered once.
 */
function facts(since: string, sinceLabel: string) {
  const all = issues();
  const ms = milestone();
  const { merges, unpushed } = mergeState(since);
  const strays = misAuthored(since);
  const { latestGate, gateIsFresh, fleetHours } = reported();
  const conflict = conflictMetrics(since);

  const closed = closedSince(all, since);
  // Meta rows are containers, not work -- see `countable` in board-data.ts, and section 6 prints the rule.
  const open = countable(all.filter((i: any) => i.state === "OPEN"));
  const blockers = open.filter((i: any) => i.milestone?.title === MILESTONE);
  const ready = readyRows(open);
  const awaiting = open.filter((i: any) => i.labelNames.includes("awaiting-merge"));

  return { since, sinceLabel, all, ms, merges, unpushed, strays, latestGate, gateIsFresh,
    fleetHours, closed, open, blockers, ready, awaiting, conflict, flow: readFlow(Date.now()),
    otherTrackers: readOtherTrackers({ trackers: homeProjectDeclaration().tracker, since }) };
}

/**
 * #4080 (row 2 of #4056): EVERY DECLARED TRACKER OTHER THAN THE HOME ONE, read the way the home tracker is (`issues()`, paged and proved complete). The home tracker is
 * the one `REPO` names, and `facts()` reads it with the rest of the edition; a tracker whose repository is `REPO` is skipped here so no tracker is read twice. A read that
 * fails is `unread` NAMING that tracker and its cause, and the other trackers' rows are still returned: a refused tracker is never an empty one.
 * @returns
 */
export function readOtherTrackers({ trackers, since, run = gh }: { trackers: readonly { key: string; repo: string; }[]; since: string; run?: (args: string[]) => string; }): { key: string; repo: string; open?: any[]; ready?: any[]; closed?: any[]; unread?: string; }[] {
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
 * A `gh issue list` cannot page, and past 1000 issues its newest-first listing drops the OLDEST rows, which
 * are the open ones the age reading exists to count (#2435 found the tracker at 1201). So the reads are split
 * by what each needs: the OPEN rows are a small set that fits one listing, and everything filed or closed in
 * the window was UPDATED in the window, so one paged REST read `since` its start holds every such row. Both
 * columns of the per-day table are then complete, and only an open set that itself fills the cap is a floor.
 */
function readFlow(now: number) {
  const shape = "number,state,createdAt,closedAt,labels";
  const openRows = rows().rowsListedIn({ repo: REPO, state: "open", limit: FLOW_LIST_LIMIT, fields: shape, run: gh });
  const since = new Date(now - (FLOW_DAYS + 1) * DAY_MS).toISOString();
  // One REST row per line, in the listing shape `flowReadings` reads: `issues` returns pull requests too, and the code host leaves them out.
  const windowRows = jsonLines(rows().windowRowsTextOf({ repo: REPO, since, run: gh }));
  const read = { rows: mergeFlowRows(openRows, windowRows), capped: openRows.length >= FLOW_LIST_LIMIT,
    source: `every open issue (\`gh issue list --state open --limit ${FLOW_LIST_LIMIT}\`) plus every issue updated since ${since} (paged REST, not capped)` };
  try {
    const raw = rows().labelEventLogTextOf({ repo: REPO, run: gh });
    return flowReadings({ ...read, events: labelEventsByIssue(parseEventLines(raw)), now });
  } catch (cause) {
    // Recorded in the edition itself, never swallowed: the other two readings do not depend on the log.
    return flowReadings({ ...read, events: null, eventsError: `the label-event log could not be read (${(cause as Error).message.split("\n")[0]})`, now });
  }
}

/**
 * Pure: the union of the open rows and the rows touched in the window, one entry per issue.
 * @template {{ number: number }} Row
 * @param openRows @param {Row[]} windowRows
 */
export function mergeFlowRows<Row extends { number: number }>(openRows: Row[], windowRows: Row[]) {
  return [...new Map([...windowRows, ...openRows].map((r) => [r.number, r])).values()];
}

/** @param raw one JSON object per line, as `--paginate` with a `--jq` that emits objects prints them */
function jsonLines(raw: string) {
  return raw.split("\n").filter((line) => line.trim().length > 0).map((line) => JSON.parse(line));
}

/**
 * Pure: the three readings from raw inputs. `events` is `null` when the event log could not be read, and
 * that is reported as unread, never as an empty history.
 * `source` and `capped` are supplied by a reader that KNOWS how it read (`readFlow` pages, so it is not
 * capped); left out, the rows are taken to be one `gh issue list --state all` of `listLimit`, which is capped
 * when it comes back full.
 */
export function flowReadings({ rows, listLimit = FLOW_LIST_LIMIT, source, capped = rows.length >= listLimit, events, eventsError, now }: { rows: any[]; listLimit?: number; source?: string; capped?: boolean; events: Map<number, any[]> | null; eventsError?: string; now: number; }) {
  const sinceMs = now - FLOW_DAYS * DAY_MS;
  const open = rows.filter((r) => r.state === "OPEN")
    .map((r) => ({ ...r, labelNames: r.labelNames ?? r.labels.map((label: any) => label.name) }));
  const perDay = filedAndClosedPerDay(rows, now);
  // The repository's event log is ISSUES AND PULL REQUESTS together, and a PR carries `session:` labels of
  // its own. Only a row in the issue listing is a row that was ever claimed, so the log is cut to those.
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
 * Pure: filed and closed per London day over the last `FLOW_DAYS` days, today included (and partial).
 * `closed` is the count of rows whose LATEST close falls on that day: every close, sweeps and not-planned
 * included, so it is not engineer throughput.
 * @param rows @param {number} now
 * @returns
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

/** The last `FLOW_DAYS` London days, oldest first. Stepped back in HALF-days and de-duplicated, because a
 * 23-hour day (spring forward) can be skipped whole by a 24-hour step.
 * @param now @returns {string[]} */
function lastDays(now: number): string[] {
  const days: string[] = [];
  for (let step = 0; days.length < FLOW_DAYS; step += 1) {
    const day = editionDay(new Date(now - step * (DAY_MS / 2)));
    if (!days.includes(day)) days.unshift(day);
  }
  return days;
}

/**
 * Pure: age of each open row in buckets, split ready / backlog / everything else so the three sum to the
 * open count the Queue section prints.
 * @param open @param {number} now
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