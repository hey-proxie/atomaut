#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: produce the #623 four-fact inventory of every branch on origin with no open PR and commits
/**
 * The command note above runs on: main lacks -- read-only, modifies nothing -- `pnpm run branches:inventory`.
 * The classification lives in `branch-inventory.ts`, which spawns nothing, so the no-token acceptance job runs that file, not this one, which reads git and `gh`.
 * Every git command here is a read except `git fetch --prune origin`, which writes only this checkout's remote-tracking refs, and every `gh` call is a `list` or `view`.
 * Deleting is not in scope: a branch is deleted by its owner, so this tool has no closing path at all.
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { REPO } from "../project/project-identity.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { rows } from "../plugins/rows.ts";
import { branchFacts, renderInventory, rowNumberFromBranch, sessionFromLabels, reconcile }
  from "./branch-inventory.ts";

/** The stdout buffer for a long listing: a paginated listing is megabytes, and the 1 MB default fails with ENOBUFS. */
const MAX_BUFFER: number = 64 * 1024 * 1024;
/**
 * `git`, as this report runs it: the hook's `GIT_*` variables off, stdin ignored, and a buffer for a long listing.
 * @param command the program to run, which is git in every call here
 * @param commandArguments its arguments
 */
const defaultRun = (command: string, commandArguments: string[]): string =>
  execFileSync(command, commandArguments,
    { encoding: "utf8", env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"], maxBuffer: MAX_BUFFER });

/**
 * The code host's program, run as `defaultRun` runs `git`: the hook's `GIT_*` variables off, stdin ignored, the same buffer, and what it prints on stderr kept to the failure's message. Started when a read first needs it.
 * @param commandArguments the gh words to run
 */
const ghRun = (commandArguments: string[]): string => rows().runnerWith({ withoutGitEnv: true, maxBuffer: MAX_BUFFER, echo: false })(commandArguments);

function main() {
  refuseUnknownFlags([], { entry: import.meta.url, command: "pnpm run branches:inventory" });
  const { counts, reconciliation, facts } = inventory();
  const drift = driftText(reconciliation.drift);
  process.stdout.write(`Read ${new Date().toISOString()} from origin after \`git fetch --prune origin\`, so deleted branches are not counted.\n\n`
    + countsText(counts, reconciliation)
    + `    reconcile (two reads, start vs end of this sweep): `
    + `${drift === "" ? "no drift -- nothing landed while this ran" : drift}\n\n`
    + `${renderInventory(facts)}\n`);
}

function driftText(drift: ReturnType<typeof reconcile>["drift"]): string {
  return Object.entries(drift).filter(([, n]) => n !== 0)
    .map(([k, n]) => `${k} ${n > 0 ? "+" : ""}${n}`).join(", ");
}

function countsText(counts: ReturnType<typeof countsNow>, { endBalanced }: ReturnType<typeof reconcile>): string {
  return `branches on origin (excluding main): ${counts.candidates}\n`
    + `  with no OPEN PR:                   ${counts.noOpenPR}\n`
    + `    merged (0 commits main lacks):   ${counts.merged}\n`
    + `    UNMERGED:                        ${counts.unmerged} carrying ${counts.commits} commits\n`
    + `    partition: ${counts.merged} + ${counts.unmerged} = ${counts.merged + counts.unmerged}`
    + `${endBalanced ? "" : "  <- DOES NOT BALANCE"}\n`;
}

/**
 * The whole inventory: the four facts for every branch with no open PR and commits main lacks. The count is read twice, at the start and at the end, because one read's sum cannot show that the sweep balanced.
 * @param given the sweep's options
 * @param given.run the function that runs a program, `defaultRun` unless a test passes its own
 */
export function inventory({ run = defaultRun } = {}) {
  const start = countsNow({ run });
  const unmerged = unmergedBranches(openPrHeads(), run);
  const found = rowsNamedBy(unmerged);
  const timelines = timelinesForUnclaimed(found);
  const end = countsNow({ run });
  return {
    counts: end,
    reconciliation: reconcile(start, end),
    facts: factsOf(unmerged, found, timelines),
  };
}

function unmergedBranches(open: ReturnType<typeof openPrHeads>, run: typeof defaultRun) {
  const noOpenPr = branchesWithTips({ run }).filter((b) => !open.has(b.branch));
  const withAhead = noOpenPr.map((b) => ({ ...b, ahead: aheadOf(b.branch, { run }) }));
  return withAhead.filter((b) => b.ahead > 0);
}

function rowsNamedBy(branches: ReturnType<typeof unmergedBranches>) {
  return rowsFor([...new Set(branches.map((b) => rowNumberFromBranch(b.branch)).filter((n) => n !== null))]);
}

function timelinesForUnclaimed(found: ReturnType<typeof rowsFor>) {
  const timelines = new Map<number | null, ReturnType<typeof timelineFor>>();
  for (const [number, row] of found) {
    if (row !== null && sessionFromLabels(row.labels) === null) timelines.set(number, timelineFor(number));
  }
  return timelines;
}

function factsOf(unmerged: ReturnType<typeof unmergedBranches>, found: ReturnType<typeof rowsFor>, timelines: ReturnType<typeof timelinesForUnclaimed>) {
  return unmerged.map((b) => branchFacts({ ...b,
    row: found.get(rowNumberFromBranch(b.branch)!) ?? null,
    timeline: timelines.get(rowNumberFromBranch(b.branch)) ?? [] }));
}

/**
 * The rows the branches name, read in one paginated REST listing rather than one call per branch, because a call per branch spends a shared limit.
 * It uses `gh api`, not `gh issue list --json`, because `--json` routes through GraphQL, the budget that runs out first.
 * The listing returns pull requests too, and they are carried, not filtered, so a branch whose number names one is reported as naming a pull request.
 * The listing is projected to four fields, `{ number, state, isPullRequest, labels }`, because the raw one is megabytes of issue bodies.
 * A number the listing never produced stays null and is reported as a fact: the row does not exist.
 * @param numbers the row numbers actually wanted, since the listing is indexed, never scanned
 */
export function rowsFor(numbers: number[]) {
  const wanted = new Set(numbers);
  const found = new Map<number, any>(numbers.map((n) => [n, null]));
  const projections = rows().issueProjectionOf({ repo: REPO, run: ghRun });
  for (const issue of projections) {
    if (wanted.has(issue.number)) found.set(issue.number, issue);
  }
  return found;
}

/**
 * The claim history for a row, fetched only when its live labels carry no session.
 * Closing a row strips its `session:` label, so the `labeled` event is read instead, since it survives every close.
 * A timeline that cannot be read reads UNKNOWN, which is a weaker claim than a wrong owner.
 * @param number the row's number
 */
export function timelineFor(number: number) {
  try {
    return rows().rowTimelineEventsOf({ repo: REPO, number, run: ghRun });
  } catch {
    return [];
  }
}

/**
 * Every branch on `origin` except `main`, with the tip sha and its commit date in one read.
 * The format takes `refname:lstrip=3` and `--exclude` drops `origin/HEAD`, because its short name `origin` would otherwise add a phantom branch.
 * The fetch prunes first, because `git fetch` without `--prune` keeps remote-tracking refs for branches already deleted on origin.
 * The fetch lives here, not in a caller, so the end-of-sweep count sees what landed or left during the sweep rather than re-reading the cache the start fetched.
 * @param given the options for the read
 * @param given.run the function that runs a program, `defaultRun` unless a test passes its own
 */
export function branchesWithTips({ run = defaultRun } = {}) {
  run("git", ["fetch", "--prune", "origin"]);
  const out = run("git", ["for-each-ref", "--format=%(refname:lstrip=3)\t%(objectname:short)\t%(committerdate:iso-strict)",
    "refs/remotes/origin", "--exclude=refs/remotes/origin/HEAD"]);
  return out.split("\n").filter((line) => line.trim() !== "").map((line) => {
    const [branch, sha, at] = line.split("\t", 3);
    return { branch, lastCommit: { sha, at } };
  }).filter((b) => b.branch !== "main");
}

/**
 * Head refs of every OPEN PR, the branches already visible to review.
 * It uses REST, not `gh pr list --json`, because `--json` routes through GraphQL, whose shared budget runs out first and would stop the inventory.
 */
export function openPrHeads() {
  return new Set(rows().openPullHeadRefsOf({ repo: REPO, run: ghRun }));
}

/**
 * How many commits this branch carries that `origin/main` does not.
 * @param branch the branch name, without `origin/`
 * @param given the options for the read
 * @param given.run the function that runs a program, `defaultRun` unless a test passes its own
 */
export function aheadOf(branch: string, { run = defaultRun } = {}) {
  return Number(run("git", ["rev-list", "--count", `origin/main..origin/${branch}`]).trim());
}

/**
 * The counts alone, cheaply -- one git read plus one REST call. Taken at the START and again at the END
 * of a sweep, because the sweep itself takes about a minute and branches land during it.
 * @param given the options for the read
 * @param given.run the function that runs a program, `defaultRun` unless a test passes its own
 */
export function countsNow({ run = defaultRun } = {}) {
  const open = openPrHeads();
  const all = branchesWithTips({ run });
  const noOpenPr = all.filter((b) => !open.has(b.branch));
  const ahead = noOpenPr.map((b) => aheadOf(b.branch, { run }));
  const unmerged = ahead.filter((n) => n > 0);
  return { candidates: all.length, noOpenPR: noOpenPr.length,
    merged: ahead.length - unmerged.length, unmerged: unmerged.length,
    commits: unmerged.reduce((a, b) => a + b, 0) };
}
if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
