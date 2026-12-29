// @ts-check
/**
 * NOTHING RUNS ON IMPORT: loading this file must run nothing, since `node -e "import(...)"` is the only real check that it still loads, and without the guard at the bottom that check would post a board edition as a side effect.
 * The guard at the bottom uses realpathSync because npm's `.bin` symlink makes a non-realpath'd comparison never match.
 */
import type { IssueRow } from "../board-data/issue-listing.types.ts";
import { readFlow } from "../board-report/queue-flow-readings.ts";
import { flow } from "../board-report/queue-flow-section.ts";
import { conflictMetricsSection, fleetHoursSection, lastGate } from "../board-report/recorded-figure-sections.ts";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { liveToolVersion } from "../lib/versions/tool-version.ts";
import { rows } from "../plugins/rows.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { isShaped } from "../trace/shaped.ts";
import { conflictMetrics, countable, daysUntil, gh, git, HOURS_MS, issues, mergeState, MILESTONE, milestone, misAuthored, READ_SET_PATHS, readSetIsNotMain, readyRows, REPO, reported } from "./board-data.ts";
import type { GhRun } from "./board-data.types.ts";
import { editionDay, editionTitle, outsideBoardOn, scheduledRunFindsWorkDone } from "./board-discussion.ts";
import type { EditionPostedOptions, OtherTrackersOptions, QueueFacts, ReportFacts, Thrown, ToolVersionReader, TrackerReading, TrackerReadRequest } from "./board-report.types.ts";
export { filedAndClosedPerDay, FLOW_DAYS, FLOW_LIST_LIMIT, flowReadings, mergeFlowRows, openRowAges, readyToClaimWaits } from "../board-report/queue-flow-readings.ts";
export { flow, flowAges, flowLatency, flowPerDay } from "../board-report/queue-flow-section.ts";
export { conflictMetricsSection, fleetHoursSection, lastGate } from "../board-report/recorded-figure-sections.ts";

const flag = (argv: string[], name: string): string | undefined => argv.find((a) => a.startsWith(`${name}=`))?.split("=").slice(1).join("=");

/**
 * @param all the issues to filter
 * @param since the ISO time a close must be at or after
 */
const closedSince = (all: IssueRow[], since: string) => all.filter((i) => i.state === "CLOSED" && i.closedAt && Date.parse(i.closedAt) >= Date.parse(since));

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
 *
 * @param argv the command's words
 */
export function main(argv: string[] = process.argv.slice(2)) {
  refuseUnknownFlags(["--post", "--issue", "--since", "--allow-dirty-read-set"],
    { entry: new URL("../commands/board/board-report-cli.ts", import.meta.url).href, command: "pnpm run board:report" });
  const isPost = argv.includes("--post");
  if (isReportAlreadyPosted(argv)) return;

  const since = flag(argv, "--since") ?? new Date(Date.now() - 24 * HOURS_MS).toISOString();
  const body = render(facts(since, `commits and closures since ${since}`));

  if (isPost) postEdition(argv, body);
  else process.stdout.write(body + "\n");
}

function isReportAlreadyPosted(argv: string[]): boolean {
  const isPost = argv.includes("--post");
  const issueToPost = flag(argv, "--issue");
  const isEditionAlreadyPosted = isPost && issueToPost && scheduledRunFindsWorkDone({ on: outsideBoardOn() }) && editionPosted({ day: editionDay(), issue: issueToPost });
  if (isEditionAlreadyPosted) process.stdout.write(`outside.board: the ${editionDay()} edition is already on issue ${issueToPost}; nothing posted\n`);
  return Boolean(isEditionAlreadyPosted);
}

function postEdition(argv: string[], body: string): void {
  const dirt = argv.includes("--allow-dirty-read-set") ? null : readSetIsNotMain();
  if (dirt) refuseDirtyPost(dirt);
  const issue = flag(argv, "--issue");
  if (!issue) refuseWithoutIssue();
  rows().commentOnIssue({ repo: REPO, issue, body: postedText(argv, body), run: gh });
  process.stdout.write(`posted to https://github.com/${REPO}/issues/${issue}\n`);
}

function refuseDirtyPost(dirt: string): never {
  console.error("REFUSING to post: the files this report reads out of the working tree are not "
    + "`main`'s, so the edition would quote something nobody has reviewed.\n\n" + dirt
    + "\n\nThe report was NOT posted and no partial edition was published. Commit and merge the read "
    + "set, or pass --allow-dirty-read-set, which posts and says so in the edition itself.\n"
    + "Read set: " + READ_SET_PATHS.join(", "));
  process.exit(3);
}

function refuseWithoutIssue(): never {
  console.error("--post needs --issue=<number>, the board-report issue to comment on. Refusing rather "
    + "than opening a new issue per report: a report per issue is how a board stops being read.");
  process.exit(2);
}

function postedText(argv: string[], body: string): string {
  return argv.includes("--allow-dirty-read-set") && readSetIsNotMain()
    ? body + "\n\n---\n\n**Posted with `--allow-dirty-read-set`.** The files this edition reads out of "
      + "the working tree are not `main`'s, so the gate line and the fleet-hours line above may quote "
      + "something unreviewed. Stated here rather than left for a reader to discover."
    : body;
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
export function editionPosted({ day, issue, now = new Date(), run = gh }: EditionPostedOptions): boolean {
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
 * @param editionFacts the facts `facts` gathers for the edition
 * @param now the instant the edition is titled for; its day is London's, from `editionDay`
 * @param readVersion answers the tool version line; injected so a test reads no git
 */
export function render(editionFacts: ReportFacts, now: Date = new Date(), readVersion: ToolVersionReader = () => readToolVersionLine()) {
  const lines = introduction(editionFacts.sinceLabel, now, readVersion);
  earlierSections(editionFacts, lines);
  laterSections(editionFacts, lines);
  return lines.join("\n");
}

function introduction(sinceLabel: string, now: Date, readVersion: ToolVersionReader): string[] {
  return [`# Board report — ${editionDay(now)}`, "", generatedLine(sinceLabel), "", toolVersionParagraph(readVersion), ""];
}

function generatedLine(sinceLabel: string): string {
  return `Generated from GitHub and git by \`pnpm run board:report\`. Nothing here is taken from what an `
    + `agent said: issues and the milestone are read from the API, merges from \`git log main\`, and the `
    + `two figures neither can supply are quoted from \`docs/board/reported/\` with their measurer `
    + `named — or declared unreported. Window: ${sinceLabel}.`;
}

function earlierSections(editionFacts: ReportFacts, lines: string[]): void {
  release(editionFacts, lines);
  blockerTable(editionFacts, lines);
  issuesClosed(editionFacts, lines);
  whatMerged(editionFacts, lines);
  authorship(editionFacts, lines);
}

function laterSections(editionFacts: ReportFacts, lines: string[]): void {
  lastGate(editionFacts, lines);
  fleetHoursSection(editionFacts, lines);
  conflictMetricsSection(editionFacts, lines);
  queue(editionFacts, lines);
  flow(editionFacts, lines);
  otherTrackerSections(editionFacts, lines);
}

/**
 * @param editionFacts the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function release(editionFacts: Pick<ReportFacts, "ms">, lines: string[]) {
  const { ms } = editionFacts;
  lines.push("## Release");
  if (ms) {
    milestoneLines(ms, lines);
  } else {
    lines.push(`No milestone titled \`${MILESTONE}\` exists. That is a tracker fault, not a schedule one.`);
  }
  lines.push("");
}

function milestoneLines(ms: NonNullable<ReturnType<typeof milestone>>, lines: string[]): void {
  const daysOut = ms.due_on ? daysUntil(ms.due_on) : null;
  lines.push(`**${ms.title}** — due ${ms.due_on ? ms.due_on.slice(0, 10) : "no date set"}`
    + `${daysOut === null ? "" : ` (${daysOut} day${daysOut === 1 ? "" : "s"} out)`}, `
    + `**${ms.open_issues} open**, ${ms.closed_issues} closed.`, "", "Every move of that date is recorded on the milestone itself, naming what moved it and which "
    + "gate found it. If the date below has changed since the last report and the milestone carries no "
    + "reason, that is the defect — not the slip.");
}

/**
 * @param editionFacts the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function blockerTable(editionFacts: Pick<ReportFacts, "blockers">, lines: string[]) {
  const { blockers } = editionFacts;
  lines.push("## Blockers");
  if (blockers.length === 0) {
    lines.push("None open on the milestone.");
  } else {
    lines.push(...blockerTableLines(blockers));
  }
  lines.push("");
}

function blockerTableLines(blockers: ReportFacts["blockers"]): string[] {
  const lines = ["| # | blocker | found by |", "|---|---|---|"];
  for (const blocker of blockers) {
    const by = blocker.labelNames.includes("gate-found") ? "a gate" : "inspection";
    lines.push(`| [#${blocker.number}](${blocker.url}) | ${blocker.title.replaceAll("|", String.raw`\|`)} | ${by} |`);
  }
  return lines;
}

/**
 * @param editionFacts the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function issuesClosed(editionFacts: Pick<ReportFacts, "merges" | "closed">, lines: string[]) {
  const { merges, closed } = editionFacts;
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
 * @param editionFacts the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function whatMerged(editionFacts: Pick<ReportFacts, "merges" | "unpushed" | "since">, lines: string[]) {
  const { merges, unpushed, since } = editionFacts;
  lines.push("## What merged", `**${merges.length}** merge${merges.length === 1 ? "" : "s"} to \`main\` since \`${since}\`, read `
    + "from `git log main --merges`, not from GitHub. **The window is stated because two correct counts "
    + "over different windows read as a disagreement** — measured on this report's first edition, where a "
    + "peer's 17 (since 09:00) and this script's 42 (since midnight) were both right.",
    "", unpushedStatement(unpushed), "");
}

function unpushedStatement(unpushed: number | null): string {
  if (unpushed === null) {
    return "**`origin/main` could not be compared** — no such ref in this checkout. Reported as unknown "
      + "rather than as zero: \"nothing is waiting to push\" and \"we could not ask\" are different answers.";
  }
  if (unpushed === 0) return levelStatement();
  return `**${unpushed} commit${unpushed === 1 ? "" : "s"} are on local \`main\` and not on `
    + `\`origin/main\`.** A flat \`origin/main\` on GitHub is therefore a HOLD, not a stall — anything `
    + "read from GitHub's default branch today is behind the work.";
}

function levelStatement(): string {
  return "All work is on GitHub: `main` and `origin/main` are level "
    + `(\`${git(["rev-parse", "--short", "main"])}\`), checked. **This report cannot itself detect an `
    + "unpushed local branch** — it runs from GitHub, which has only what was pushed — so this line "
    + "records the rule rather than proving it. A branch found unpushed by the dispatcher's count "
    + "appears here as an exception.";
}

/**
 * @param editionFacts the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function authorship(editionFacts: Pick<ReportFacts, "strays">, lines: string[]) {
  const { strays } = editionFacts;
  if (strays.length > 0) lines.push(...authorshipLines(strays));
}

function authorshipLines(strays: ReportFacts["strays"]): string[] {
  return [
    "## Commit authorship — a known defect, not a discovery",
    `${strays.length} commit${strays.length === 1 ? "" : "s"} in this window are authored by an `
      + `address that is not the repository owner's: ${[...new Set(strays.map((s) => s.email))].join(", ")}.`,
    "",
    AUTHORSHIP_CAUSE,
    "",
  ];
}

const AUTHORSHIP_CAUSE = "Cause, measured: a test spawned git with `cwd: tmpdir` but no sanitised `env`, and under the "
  + "pre-push hook `GIT_DIR` beats `cwd`, so it wrote its identity into the real config. **cwd is not "
  + "isolation for a git subprocess.** Decision on record: history stays — no force-push while agents "
  + "hold branches off `main`. Tracked as an issue; the fix that matters is the discovery test over "
  + "every git-shelling test, not the config unset.";

/**
 * @param editionFacts the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function queue(editionFacts: QueueFacts, lines: string[]) {
  const { open, ready, awaiting } = editionFacts;
  lines.push("## Queue", `**Ready ${ready.length}** · **Awaiting merge ${awaiting.length}** · **Open ${open.length}**`);
  if (ready.length > 0) {
    return;
  }

  lines.push("", "An empty Ready column is a legitimate end state, not a broken filter — the other columns "
    + `still hold ${open.length - ready.length} row(s), which is what tells the two apart.`);
}

/**
 * Rows carry the key form so a row 7 here is not the home tracker's. The queue flow and the milestone are the home tracker's alone: the flow reads that repository's label-event log, and a second tracker has no `v1` milestone to be late against.
 * @param editionFacts the facts `facts` gathers for the edition
 * @param lines the report's lines, appended to in place
 */
export function otherTrackerSections(editionFacts: Partial<Pick<ReportFacts, "otherTrackers">>, lines: string[]) {
  const trackers = editionFacts.otherTrackers ?? [];
  for (const tracker of trackers) trackerSection(tracker, lines);
}

function trackerSection(tracker: ReturnType<typeof readOtherTrackers>[number], lines: string[]): void {
  lines.push("", `## Tracker${tracker.key === "" ? "" : ` \`${tracker.key}\``} (${tracker.repo})`);
  if (tracker.unread === undefined) {
    trackerRows(tracker, lines);
  } else {
    lines.push(`**NOT READ** — ${tracker.unread}. The rows of \`${tracker.repo}\` are absent from this edition, which is not the same as there being none.`);
  }
}

function trackerRows(tracker: ReturnType<typeof readOtherTrackers>[number], lines: string[]): void {
  const { open = [], ready = [], closed = [] } = tracker;
  lines.push(`**Ready ${ready.length}** · **Open ${open.length}** · **Closed in this window ${closed.length}**`);
  const link = (r: IssueRow) => `- [${trackerRowName(tracker.key, r.number)}](${r.url}) ${r.title}`;
  if (ready.length > 0) lines.push("", "Ready:", ...ready.map(link));
  if (closed.length > 0) lines.push("", "Closed:", ...closed.map(link));
}

/**
 * The line a reader finds under the header to say which atomaut made this report. It calls `liveToolVersion` rather than spelling out which tag is live, because a second spelling could disagree with it.
 * A tool checkout at no release tag cannot name a version, so the report says so with the cause rather than print a guess or a blank.
 * @param run the git call in the tool checkout; `liveToolVersion` supplies its own when left out, and the test injects one
 * @returns `atomaut vX.Y.Z`
 */
export function readToolVersionLine(run?: GhRun): string {
  const tag = liveToolVersion(run);
  if (tag === null) throw new Error("no release tag points at the tool checkout's HEAD");
  return `atomaut ${tag}`;
}

/**
 * @param readVersion answers the version line, or throws, or answers nothing, when it cannot
 * @returns the version line, or a line saying why it was not read
 */
function toolVersionParagraph(readVersion: ToolVersionReader): string {
  try {
    return versionLineOf(readVersion);
  } catch (error) {
    return `atomaut version not read: ${String(messageOf(error)).split("\n", 1)[0]}`;
  }
}

function messageOf(error: unknown): unknown {
  return (isShaped<Thrown>(error) ? error.message : undefined) ?? error;
}

function versionLineOf(readVersion: ToolVersionReader): string {
  const line = readVersion()?.trim();
  if (line) return line;
  throw new Error("the version reader answered nothing");
}

/**
 * Everything the sections read, gathered once. Every figure is read from GitHub or git here, never from what an agent reported, because a figure read from the wrong place is true of something else.
 * Meta rows are containers, not work, so the open rows exclude them.
 * @param since the ISO time the window starts at
 * @param sinceLabel the window's start, as the report words it
 */
export function facts(since: string, sinceLabel: string) {
  const all = issues();
  const ms = milestone();
  const { merges, unpushed } = mergeState(since);
  const strays = misAuthored(since);
  const { latestGate, gateIsFresh, fleetHours } = reported();
  const conflict = conflictMetrics(since);

  const { open, blockers, ready, awaiting } = openRowSets(all);

  return { since, sinceLabel, all, ms, merges, unpushed, strays, latestGate, gateIsFresh,
    ...(fleetHours !== undefined && { fleetHours }), closed: closedSince(all, since), open, blockers, ready, awaiting, conflict, flow: readFlow(Date.now()),
    otherTrackers: readOtherTrackers({ trackers: homeProjectDeclaration().tracker, since }) };
}

function openRowSets(all: ReturnType<typeof issues>) {
  const open = countable(all.filter((i) => i.state === "OPEN"));
  const blockers = open.filter((i) => i.milestone?.title === MILESTONE);
  const ready = readyRows(open);
  const awaiting = open.filter((i) => i.labelNames.includes("awaiting-merge"));
  return { open, blockers, ready, awaiting };
}

/**
 * A tracker whose repository is `REPO` is skipped here, so no tracker is read twice: `facts()` reads the home tracker with the rest of the edition.
 * A read that fails is `unread`, naming that tracker and its cause, and the other trackers' rows are still returned, since a refused tracker is never an empty one.
 * @param given the declared trackers, the window's start and the git-host call
 * @param given.trackers the declared trackers, each with its key and repository
 * @param given.since the ISO time closed rows must be at or after
 * @param given.run how the GitHub CLI is run; the default calls `gh`
 */
export function readOtherTrackers({ trackers, since, run = gh }: OtherTrackersOptions): TrackerReading[] {
  return trackers.filter((tracker) => tracker.repo !== REPO).map(({ key, repo }) => {
    try {
      return readTracker({ key, repo, since, run });
    } catch (error) {
      return { key, repo, unread: (error as Error).message.split("\n", 1)[0] };
    }
  });
}

function readTracker({ key, repo, since, run }: TrackerReadRequest) {
  const all = issues({ run, repo });
  const open = countable(all.filter((i) => i.state === "OPEN"));
  return { key, repo, open, ready: readyRows(open), closed: closedSince(all, since) };
}
