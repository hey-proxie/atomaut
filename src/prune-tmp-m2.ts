/**
 * Split out of `src/prune-tmp.ts` so every part stays within 500 lines (max-lines burndown, module 38 declarations).,Moved: ACTIVITY_WINDOW_MS, Authorities, FIXTURE_REFUSALS_PRINTED, FIXTURE_WINDOW_MS, MAX_EXAMINED_PER_RUN, MAX_RUN_MS, PathStatus, PruneReport, SCRATCHPAD_DEPTH, SCRATCHPAD_ROOT, SCRATCHPAD_ROOT_NAME, UUID, Verdict, activityVerdict, agedFamilyOf, agedPaths, appliedBody, classifyEntry, defaultRun, dryRunBody, familyOf, fixturePaths, formatAppliedReport, formatDryRunReport, openPullRequests, ownerVerdict, pruneTmp, refusalLines, refusalOutcome, refuse, reportLines, reviewVerdict, selfSessions, sessionVerdict, sleep, statusOf, sweepOne, sweepablePaths. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { lstatSync } from "node:fs";
import { join } from "node:path";
import type { RowsRun } from "./plugins/contracts/code-host-rows.ts";
import { rows } from "./plugins/rows.ts";
import { claimRefusal, recordRemoval } from "./worktree-removal.ts";
import {
  DOOMED_PREFIX, FIXTURE_PREFIXES, MAX_REMOVALS_PER_RUN, MS_PER_HOUR, OPEN_PR_LIMIT,
  RemovalBudget, childNames, claimOnTrees, directChildren, doomedPaths, heldEntries,
  newestMtimeMs, processStrings, relativeUnder, removeFromLeaves, removeRecorded,
  reviewPullRequest, settledBecause, topEntries, youngAgedReason, youngByItself,
} from "./prune-tmp-m1.ts";
import type { Family } from "./prune-tmp-m1.ts";

export const ACTIVITY_WINDOW_MS = 24 * MS_PER_HOUR;

/** Where session scratchpads live, relative to the tmp root: `<tmp>/claude-1000/<project>/<uuid>`. */
export const SCRATCHPAD_ROOT = "claude-1000";

/** The scratchpad root under any uid (`claude-1000`, `claude-1001`): the aged family leaves every one of them alone. */
const SCRATCHPAD_ROOT_NAME = /^claude-\d+$/;

/** `<root>/<project>/<uuid>`: the depth at which a scratchpad belongs to ONE session. */
const SCRATCHPAD_DEPTH = 3;

/** The most paths one run will look at, so a `/tmp` of young fixtures costs a bounded number of `stat` calls, not 120,000. */
export const MAX_EXAMINED_PER_RUN = 10 * MAX_REMOVALS_PER_RUN;

/** The most wall-clock time one run spends walking and removing before it stops and leaves the rest to the next: the unit's `TimeoutStartSec` is 50 s, and a run killed mid-way is a state the next run must finish. */
export const MAX_RUN_MS = 30_000;

/** How many refusals of the fixture family are printed one by one; the rest are tallied by reason (a run can refuse thousands). */
const FIXTURE_REFUSALS_PRINTED = 10;

/** How long a fixture directory must have been untouched. One hour: a test run is minutes, and the HELD check covers a slow one. */
export const FIXTURE_WINDOW_MS = MS_PER_HOUR;

/** A session uuid, as the scratchpad directories spell it. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** `agedOwner`: the user whose entries the aged family may sweep (A11-348); without it a name from no family is unrecognised. `owner`: whose a path is. */
export type Authorities = { openPrs: Set<number> | "unknown", held: Set<string> | "unknown", selfSessions: Set<string>, now: number, windowMs?: number, fixtureWindowMs?: number, mtime?: (path: string) => number | "unknown", agedOwner?: number, owner?: (path: string) => PathStatus };

export type Verdict = { path: string, family: Family["family"], verdict: "remove" | "refuse", reason: string };

/** Whose a path is and which filesystem it is on, or `"unknown"`. */
export type PathStatus = { uid: number, dev: number } | "unknown";

/**
 * `tmpEntries` is how many entries the root held when the run began, read before any removal. `candidates` is every path the walk found and `examined` the ones this run looked at, so the difference is what the run's budget left for the next one. `partial` is a tree whose removal began and was stopped at a leaf by the budget: it is neither removed nor failed.
 */
export type PruneReport = { tmpEntries: number | "unknown", examined: number, candidates: number, removable: Verdict[], refused: Verdict[], removed: string[], partial: string[], failed: { path: string, reason: string }[] };

/**
 * One path's turn: classify it, then (under `--apply`) remove it, putting the outcome in `report`.
 */
function sweepOne(path: string, { tmpRoot, authorities, budget, report, deps }: { tmpRoot: string; authorities: Authorities; budget: RemovalBudget; report: PruneReport; deps: Parameters<typeof pruneTmp>[1] & {}; }) {
  const { dryRun = true, remove, claim = claimRefusal, record = recordRemoval, pause = sleep } = deps;
  const verdict = classifyEntry(path, tmpRoot, authorities);
  if (verdict.verdict === "refuse") { report.refused.push(verdict); return; }
  // #2782: a whole directory goes, and any worktree inside it goes too -- so the ROW of each is read first, in the dry run
  // as well, because the listing is this tool's own answer and a path it lists as removable must be one `--apply` removes.
  const claimed = claimOnTrees(path, claim);
  if (claimed.refused) { report.refused.push({ ...verdict, verdict: "refuse", reason: claimed.reason }); return; }
  report.removable.push(verdict);
  if (dryRun) { budget.spend(); return; }
  const remover = remove ?? ((target) => removeFromLeaves(target, budget, pause));
  const outcome = removeRecorded(path, tmpRoot, { remove: remover, record, family: verdict.family });
  if (outcome.failure !== null) report.failed.push({ path, reason: outcome.failure });
  else if (outcome.finished) report.removed.push(path);
  else report.partial.push(outcome.path);
  // A remover that was handed in does not spend the budget itself, so a run over one still stops after `maxRemovals` paths.
  if (remove !== undefined) budget.spend();
}

/** @type {(ms: number) => void} A synchronous sleep: the whole tool is synchronous, and the pause is the point of the run's shape. */
const sleep: (ms: number) => void = (ms): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/**
 * THE CLASSIFIER: one path in, one verdict and one REASON out.
 *
 * Every branch that cannot answer says so and refuses. There is deliberately no default that reads
 * "could not tell" as "safe to remove" -- that collapse is the defect `prune-worktrees.ts`'s
 * INCONCLUSIVE bucket exists for, and here it would be unrecoverable rather than merely wrong.
 *
 * The ORDER below decides which reason is printed and nothing else: every one of these refuses, so a path
 * that trips two is removed by neither. Self before held because "this is your own scratchpad" is the
 * more actionable sentence, and both before the pull request because they are true regardless of it.
 *
 * @param absolutePath @param {string} tmpRoot @param {Authorities} authorities @returns {Verdict}
 */
export function classifyEntry(absolutePath: string, tmpRoot: string, authorities: Authorities): Verdict {
  const relative = relativeUnder(absolutePath, tmpRoot);
  if (relative === null) {
    return refuse(absolutePath, "unknown", `outside ${tmpRoot} -- this tool removes nothing it did not walk`);
  }
  const named = familyOf(relative);
  const family = named.family === "unknown" && authorities.agedOwner !== undefined ? agedFamilyOf(relative) : named;
  if (family.family === "unknown") {
    return refuse(absolutePath, "unknown",
      "unrecognised: no family owns this name, so nothing here can say whether it is finished");
  }
  return sessionVerdict(absolutePath, family, authorities) ?? reviewVerdict(absolutePath, family, authorities)
    ?? ownerVerdict(absolutePath, tmpRoot, family, authorities) ?? activityVerdict(absolutePath, family, authorities);
}

/** The last authority, and the only one that can see a live session holding nothing open.
 * @param path @param {Family} family @param {Authorities} authorities @returns {Verdict} */
function activityVerdict(path: string, family: Family, { now, windowMs = ACTIVITY_WINDOW_MS, fixtureWindowMs = FIXTURE_WINDOW_MS, mtime = newestMtimeMs }: Authorities): Verdict {
  // A tree this tool already began removing is finished at any age: the rename that marked it came AFTER the age check.
  if (family.family === "doomed") {
    return { path, family: family.family, verdict: "remove", reason: "a removal this tool began and did not finish" };
  }
  const newest = mtime(path);
  if (newest === "unknown") {
    return refuse(path, family.family, "its newest write time could not be read, so it is not known to be cold");
  }
  const ageMs = now - newest;
  const hours = (ms: number) => (ms / MS_PER_HOUR).toFixed(1);
  const window = family.family === "fixture" ? fixtureWindowMs : windowMs;
  if (ageMs < window) {
    // A fixed sentence for a fixture or an aged entry, so thousands of young ones tally as ONE reason in the report rather than thousands of lines.
    if (family.family === "fixture") return refuse(path, family.family, `a test fixture written less than ${hours(window)}h ago, so a test may still be using it`);
    if (family.family === "aged") return refuse(path, family.family, youngAgedReason(window));
    return refuse(path, family.family, `written ${hours(ageMs)}h ago, inside the ${hours(window)}h window -- a session may still be using it`);
  }
  return { path, family: family.family, verdict: "remove", reason: `${settledBecause(family)}, and nothing has written here for ${hours(ageMs)}h` };
}

/** The aged family's refusals for an entry that is not the sweeping user's, or sits on another filesystem than the root (a mount point: removing "its" files would delete the mounted filesystem's), or `null` when neither, or the path is not an aged one. An entry that cannot be read is refused, not assumed ours.
 * @param path @param {string} tmpRoot @param {Family} family @param {Authorities} authorities @returns {Verdict | null} */
function ownerVerdict(path: string, tmpRoot: string, family: Family, { agedOwner, owner = statusOf }: Authorities): Verdict | null {
  if (family.family !== "aged") return null;
  const here = owner(path);
  const root = owner(tmpRoot);
  if (here === "unknown" || root === "unknown") return refuse(path, family.family, "its owner and filesystem could not be read, so it is not known to be the agent user's");
  if (here.uid !== agedOwner) return refuse(path, family.family, `owned by uid ${here.uid}, not the agent user's ${agedOwner}: not this host's work to remove`);
  return here.dev === root.dev ? null : refuse(path, family.family, "a mount point: it is on another filesystem than the tmp root, and removing it would empty that filesystem");
}

/** @param path @returns {PathStatus} */
function statusOf(path: string): PathStatus {
  try {
    const { uid, dev } = lstatSync(path);
    return { uid, dev };
  } catch { return "unknown"; }
}

/** The pull request refusal, or `null` when the path is not a review leftover or its pull request is closed.
 * @param path @param {Family} family @param {Authorities} authorities @returns {Verdict | null} */
function reviewVerdict(path: string, family: Family, { openPrs }: Authorities): Verdict | null {
  if (family.family !== "review") return null;
  if (openPrs === "unknown") {
    return refuse(path, family.family,
      `the open pull request list could not be read, so #${family.pr} cannot be called closed`);
  }
  return openPrs.has(family.pr)
    ? refuse(path, family.family, `pull request #${family.pr} is OPEN -- this is somebody's current review`)
    : null;
}

/** The two refusals that are about the path being SOMEBODY'S, or `null` when neither fires.
 * @param path @param {Family} family @param {Authorities} authorities @returns {Verdict | null} */
function sessionVerdict(path: string, family: Family, { held, selfSessions }: Authorities): Verdict | null {
  if (family.family === "scratchpad" && selfSessions.has(family.session)) {
    return refuse(path, family.family,
      `this is the sweeping session's OWN scratchpad (CLAUDE_CODE_SESSION_ID=${family.session})`);
  }
  if (held === "unknown") {
    return refuse(path, family.family, "/proc could not be listed, so no process could be asked whether it holds this");
  }
  return held.has(path)
    ? refuse(path, family.family, "a running process holds this open, names it in its argv, or is standing in it")
    : null;
}

/** The report an applied run prints: what it removed, and what it did not. */
export function formatAppliedReport(report: PruneReport): string {
  return `tmp-entries: ${report.tmpEntries}\n${appliedBody(report)}`;
}

/** The applied run's body, which says what was removed and never that a dry run would remove it. */
function appliedBody(report: PruneReport): string {
  if (report.candidates === 0) {
    return "nothing to remove: 0 classified path(s) found -- nothing was removed";
  }
  return reportLines(report, `removed ${report.removed.length} of ${report.examined} classified path(s):`).join("\n");
}

/**
 * What `main()` prints: the `tmp-entries:` reading, then the examined count, then every removal and every refusal WITH ITS REASON.
 *
 * THE EXAMINED COUNT IS WHAT MAKES A ZERO MEAN SOMETHING (#933). "0 removable of 1,306 examined" and "0
 * removable" are different claims, and only the first can be seen to be wrong: a sweep that walked
 * nothing reports the cleanest possible output and is indistinguishable from a clean host.
 *
 * REFUSALS ARE PRINTED, NOT COUNTED. The row this closes asks for anything a process holds open to be
 * "said as a refusal with a reason rather than silently skipped", and a refusal folded into a total is
 * exactly a silent skip wearing a number.
 *
 * @param report @returns {string}
 *
 * The line `tmp-entries: <N>` comes first in EVERY report, nothing-to-remove included (#3868): a run that finds nothing is the one whose count is read hardest,
 * and the user journal of the janitor's unit is the only record of what `/tmp` held on a given day (#3849's done-when 2). It is the count at the START of
 * the run, so the next run reads what this one's removals left.
 */
export function formatDryRunReport(report: PruneReport): string {
  return `tmp-entries: ${report.tmpEntries}\n${dryRunBody(report)}`;
}

/**
 * The dry run's body. WOULD REMOVE versus REMOVED, never the same word: a listing that says "removed" is indistinguishable
 * from a run that removed, and the dry run exists so a session can read the list one cycle before its scratchpad disappears.
 */
function dryRunBody(report: PruneReport): string {
  if (report.candidates === 0) {
    return "nothing to remove: 0 classified path(s) found (a dry run) -- nothing was removed";
  }
  return reportLines(report, `WOULD REMOVE ${report.removable.length} of ${report.examined} classified path(s) -- nothing has been `
    + "removed; pass --apply, and announce the list one cycle first so no session loses its scratchpad:").join("\n");
}

/**
 * The lines both bodies share after their header, in the order every report prints them.
 */
function reportLines(report: PruneReport, header: string): string[] {
  const lines = [header];
  for (const entry of report.removable) lines.push(`  ${entry.path}  [${entry.family}] -- ${entry.reason}`);
  if (report.partial.length > 0) {
    lines.push(`${report.partial.length} tree(s) stopped at the run's budget and are partly removed; the next run finishes them:`);
    for (const path of report.partial) lines.push(`  ${path}`);
  }
  if (report.failed.length > 0) {
    lines.push(`${report.failed.length} path(s) could NOT be removed and are still there:`);
    for (const entry of report.failed) lines.push(`  ${entry.path} -- ${entry.reason}`);
  }
  lines.push(`refused ${report.refused.length} path(s), each with its reason -- nothing here was removed:`);
  lines.push(...refusalLines(report.refused));
  const deferred = report.candidates - report.examined;
  if (deferred > 0) lines.push(`${deferred} more classified path(s) were not looked at: one run is bounded (${MAX_REMOVALS_PER_RUN} removals, ${MAX_EXAMINED_PER_RUN} entries read, ${MAX_RUN_MS / 1000} s), and the next run takes them.`);
  return lines;
}

/**
 * Every refusal with its reason, except that a fixture or aged refusal past the first few of its family is TALLIED BY REASON: a run over a busy `/tmp` refuses
 * thousands of young entries, and a thousand identical lines hide the one that is not. The tally still names the family, the reason and the count.
 * @param refused @returns {string[]}
 */
function refusalLines(refused: Verdict[]): string[] {
  const lines = [];
  const tally: Map<string, number> = new Map();
  const printed: Map<string, number> = new Map();
  for (const entry of refused) {
    const outcome = refusalOutcome({ entry, printed });
    if ("counted" in outcome) tally.set(outcome.key, (tally.get(outcome.key) ?? 0) + 1);
    else lines.push(outcome.line);
  }
  for (const [key, count] of tally) {
    const [family, reason] = key.split("\0");
    lines.push(`  ...and ${count} more [${family}] -- ${reason}`);
  }
  return lines;
}

function refusalOutcome({ entry, printed }: { entry: Verdict; printed: Map<string, number>; }): { counted: true; key: string; } | { line: string; } {
  if (entry.family === "fixture" || entry.family === "aged") {
    const seen = printed.get(entry.family) ?? 0;
    if (seen >= FIXTURE_REFUSALS_PRINTED) {
      const key = `${entry.family}\0${entry.reason}`;
      return { counted: true, key };
    }
    printed.set(entry.family, seen + 1);
  }
  return { line: `  ${entry.path}  [${entry.family}] -- ${entry.reason}` };
}

/**
 * The whole flow: walk the families, classify each path, and -- only under `--apply` -- remove the ones every authority called dead,
 * until the run's budget is spent.
 *
 * `dryRun` SKIPS THE REMOVAL AND NOTHING ELSE. Same walk, same classifier, same reasons, so the listing
 * is this tool's own answer rather than a second implementation of it -- the shape `prune-worktrees.ts`
 * records a hand-rolled re-implementation getting wrong on 99 of 114 worktrees.
 *
 * THE ORDER IS THE STATE MACHINE: trees an earlier run began removing first (a killed run leaves exactly that), then the two
 * original families, then the fixtures. A dry run spends one unit of budget per path it would remove, so its listing is the size of one run.
 *
 * @param tmpRoot the string
 * @param [deps] `claim` and `record` are #2782's: the ROW's claim
 *   on any worktree inside a path, and the removal's log line. `families` narrows the walk (the timer passes the fixtures, the unfinished trees and the
 *   aged entries); `remove` returns `false` for "stopped before the end", and anything else is "finished". `uid` is the user whose entries the aged
 *   family may remove (the process's own), and the aged family is walked only when `families` names it; `owner` says whose a path is and on which device (lstat's, unless a test hands one in). `maxMs` bounds the run's wall clock.
 * @param deps.dryRun `dryRun` SKIPS THE REMOVAL AND NOTHING ELSE.
 * @param deps.now the number
 * @param deps.windowMs the number
 * @param deps.fixtureWindowMs the number
 * @param deps.env the env
 * @param deps.run the run
 * @param deps.procRoot the string
 * @param deps.remove `remove` returns `false` for "stopped before the end", and anything else is "finished".
 * @param deps.claim `claim` and `record` are #2782's: the ROW's claim on any worktree inside a path, and the removal's log line.
 * @param deps.record `claim` and `record` are #2782's: the ROW's claim on any worktree inside a path, and the removal's log line.
 * @param deps.pause the function
 * @param deps.maxRemovals the number
 * @param deps.maxExamined the number
 * @param deps.maxMs `maxMs` bounds the run's wall clock.
 * @param deps.families `families` narrows the walk (the timer passes the fixtures, the unfinished trees and the aged entries)
 * @param deps.uid `uid` is the user whose entries the aged family may remove (the process's own), and the aged family is walked only when `families` names it
 * @param deps.owner `owner` says whose a path is and on which device (lstat's, unless a test hands one in).
 * @returns
 */
export function pruneTmp(tmpRoot: string, deps: {
    dryRun?: boolean; now?: number; windowMs?: number; fixtureWindowMs?: number; env?: NodeJS.ProcessEnv;
    run?: typeof defaultRun; procRoot?: string; remove?: (path: string) => void | boolean;
    claim?: typeof claimRefusal; record?: typeof recordRemoval; pause?: (ms: number) => void;
    maxRemovals?: number; maxExamined?: number; maxMs?: number; families?: Family["family"][]; uid?: number; owner?: (path: string) => PathStatus;
} = {}): PruneReport {
  const { now = Date.now(), windowMs, fixtureWindowMs, env = process.env, run, procRoot, owner,
    maxRemovals = MAX_REMOVALS_PER_RUN, maxExamined = MAX_EXAMINED_PER_RUN, maxMs = MAX_RUN_MS, families, uid = process.getuid?.() } = deps;
  const wanted = (family: Family["family"]) => families === undefined || families.includes(family);
  const topRead = topEntries(tmpRoot);
  const queueOf = () => {
    // THE AGED FAMILY IS NEVER IN A RUN THAT NAMED NO FAMILIES: `--tmp=<dir>` can point this tool anywhere, and "every direct child that user owns and nobody has written for a day" is a sweep of whatever that is. It is asked for by name (`--timer`).
    const wantsAged = families?.includes("aged") === true && uid !== undefined;
    const top = topRead ?? [];
    return [...(wanted("doomed") ? doomedPaths(tmpRoot, top) : []),
      ...sweepablePaths(tmpRoot, top).filter((path) => wanted(familyOf(relativeUnder(path, tmpRoot) ?? "").family)),
      ...(wanted("fixture") ? fixturePaths(tmpRoot, top) : []),
      ...(wantsAged ? agedPaths(tmpRoot, top) : [])];
  };
  const queue = queueOf();
  const strings = processStrings(procRoot);
  let openPrs: Set<number> | "unknown" | undefined;
  // The pull request list is read only when a review leftover is reached: a timer that sweeps fixtures must not spend the GraphQL pool every minute.
  const readOpenPrs = () => (openPrs ??= openPullRequests({ run }));
  const budget = new RemovalBudget(maxRemovals);
  const report: PruneReport = { tmpEntries: topRead === null ? "unknown" : topRead.length, examined: 0, candidates: queue.length, removable: [], refused: [], removed: [], partial: [], failed: [] };
  const stopAt = Date.now() + maxMs;
  const read = { other: 0, aged: 0 };
  const sweepCandidate = (path: string): void => {
    const aged = agedFamilyOf(relativeUnder(path, tmpRoot) ?? "").family === "aged";
    // An entry's own mtime is a LOWER bound on its newest write, so one inside the window is young without reading below it. Those cost one `lstat` and no part of the read cap: with the cap spent on young entries sorted ahead of an old one, the old one would never be reached.
    if (aged && youngByItself(path, now, windowMs ?? ACTIVITY_WINDOW_MS)) { report.examined += 1; report.refused.push(refuse(path, "aged", youngAgedReason(windowMs ?? ACTIVITY_WINDOW_MS))); return; }
    const family = aged ? "aged" : "other";
    if (read[family] >= maxExamined) return;
    read[family] += 1; report.examined += 1;
    const authorities: Authorities = { openPrs: familyOf(relativeUnder(path, tmpRoot) ?? "").family === "review" ? readOpenPrs() : new Set(), held: heldEntries([path], strings), selfSessions: selfSessions(env), now, windowMs, fixtureWindowMs, agedOwner: uid, owner };
    sweepOne(path, { tmpRoot, authorities, budget, report, deps });
  };
  for (const path of queue) {
    if (budget.isSpent() || Date.now() >= stopAt) break;
    sweepCandidate(path);
  }
  return report;
}

/** @param path @param {Family["family"]} family @param {string} reason @returns {Verdict} */
const refuse = (path: string, family: Family["family"], reason: string): Verdict => ({ path, family, verdict: ("refuse" as const), reason });

/**
 * The open pull request numbers, or `"unknown"` -- NEVER a partial set.
 *
 * ABSENCE FROM THIS SET IS WHAT AUTHORISES A REMOVAL, so every way of failing to read it has to answer
 * `"unknown"` rather than an empty or short list: `gh` missing, the pool exhausted, the JSON unparseable,
 * or the listing truncated at the limit. An empty set is a legitimate answer (no pull request is open) and
 * is returned as one; a set that CAME BACK SHORT is not.
 *
 * Spends the GRAPHQL pool, once per run -- `gh pr list` is a `gh` subcommand, not `gh api` (the two read
 * different pools, and a healthy `core` says nothing about `graphql`).
 *
 * @param [deps]
 * @param deps.run the run
 * @returns
 */
export function openPullRequests({ run = defaultRun }: { run?: typeof defaultRun; } = {}): Set<number> | "unknown" {
  let parsed: unknown;
  try {
    parsed = JSON.parse(run(rows().openPullListArgs(OPEN_PR_LIMIT, "number")));
  } catch {
    return "unknown";
  }
  if (!Array.isArray(parsed) || parsed.length >= OPEN_PR_LIMIT) return "unknown";
  const numbers = parsed.map((row) => (row as { number?: unknown })?.number);
  // `typeof`, not `Number(...)`: a coercion turns `"2049"` and `null` into plausible numbers, and a
  // listing shaped differently from the one this function asked for is a listing it did not understand.
  return numbers.every((n) => typeof n === "number" && Number.isInteger(n))
    ? new Set((numbers as number[])) : "unknown";
}

/** The code host's own runner (A11-160, step 8): the one read of this file that reaches it is the list of open pull requests below. */
const defaultRun: RowsRun = (args) => rows().runnerWith({})(args);

/**
 * Every path in the two families this tool classifies, absolute. Anything else under `/tmp` is not walked
 * -- see this file's header for why a tool that cannot say what `board.json` is for does not offer to
 * remove it.
 *
 * @param tmpRoot @param {import("node:fs").Dirent[]} [top] `tmpRoot`'s own entries when the caller already read them @returns {string[]}
 */
export function sweepablePaths(tmpRoot: string, top: import("node:fs").Dirent[] = topEntries(tmpRoot) ?? []): string[] {
  const topNames = top.map((entry) => entry.name);
  const review = topNames.filter((name) => familyOf(name).family === "review").map((name) => join(tmpRoot, name));
  const scratchRoot = join(tmpRoot, SCRATCHPAD_ROOT);
  const scratchpads = childNames(scratchRoot).flatMap((project) =>
    childNames(join(scratchRoot, project))
      .filter((session) => UUID.test(session))
      .map((session) => join(scratchRoot, project, session)));
  return [...review, ...scratchpads].sort();
}

/**
 * The fixture directories directly under `tmpRoot`: a DIRECTORY (a file or a symlink with a fixture's name is not what the fixtures make)
 * whose name carries one of `FIXTURE_PREFIXES`. Names only, one `readdir` and no `stat`, because this is called over a `/tmp` of 120,000
 * entries every minute and the age is read lazily, for as many as the run can use.
 * @param tmpRoot @param {import("node:fs").Dirent[]} [top] @returns {string[]}
 */
export function fixturePaths(tmpRoot: string, top: import("node:fs").Dirent[] = topEntries(tmpRoot) ?? []): string[] {
  return directChildren(tmpRoot, top, (name) => familyOf(name).family === "fixture");
}

/**
 * The entries directly under `tmpRoot` in the aged family (A11-348), names only: whether one is the agent's, and how old, is read lazily by {@link classifyEntry},
 * for as many as the run can use. Entries of any type, because a log or a body file is as much a leftover as a directory.
 * @param tmpRoot @param {import("node:fs").Dirent[]} [top] @returns {string[]}
 */
export function agedPaths(tmpRoot: string, top: import("node:fs").Dirent[] = topEntries(tmpRoot) ?? []): string[] {
  return top.filter((entry) => agedFamilyOf(entry.name).family === "aged").map((entry) => join(tmpRoot, entry.name)).sort();
}

/**
 * Whether a name is in the AGED family (A11-348): a direct child of the tmp root that no other family owns and that is not the scratchpad root.
 *
 * `familyOf` stays what it was -- a name from nobody's family is `unknown` -- so the aged family is a SECOND, opt-in reading that
 * {@link classifyEntry} makes only when it is handed the user whose entries it may sweep. It is what the ticket asks of `/tmp`: an entry the agent user
 * owns that nobody has written for a day is gone, whatever its name, because the board's count of `/tmp` includes the reviewers' and the
 * workers' scratch files and logs (`a11-290-accept.*`, `body3.md`, `agr.log`), which no list of prefixes will ever finish naming.
 *
 * THE SCRATCHPAD ROOT IS EXCLUDED, and so is everything below the top level: `claude-1000` is the one entry whose age says nothing (its mtime moves only when a
 * project directory is made, while a session writes ten levels down), and what is in it is the scratchpad family's, which waits for #2166's announced cycle.
 *
 * @param relativePath a path relative to the tmp root, `/`-separated
 * @returns
 */
export function agedFamilyOf(relativePath: string): Family {
  const parts = relativePath.split("/").filter((part) => part !== "");
  if (parts.length !== 1 || SCRATCHPAD_ROOT_NAME.test(parts[0]) || familyOf(parts[0]).family !== "unknown") return { family: "unknown" };
  return { family: "aged" };
}

/**
 * Which family a path BELONGS TO, read from its name alone -- pure, so the test can ask it about a
 * spelling without that spelling existing on any host.
 *
 * @param relativePath a path relative to the tmp root, `/`-separated
 * @returns
 */
export function familyOf(relativePath: string): Family {
  const parts = relativePath.split("/").filter((part) => part !== "");
  if (parts[0] === SCRATCHPAD_ROOT) {
    // `<root>/<project>/<uuid>` and nothing shallower: the project directory itself is shared by every
    // session that ever ran there, and removing it takes the live ones with it.
    if (parts.length !== SCRATCHPAD_DEPTH || !UUID.test(parts[2])) return { family: "unknown" };
    return { family: "scratchpad", session: parts[2], project: parts[1] };
  }
  if (parts.length !== 1) return { family: "unknown" };
  if (parts[0].startsWith(DOOMED_PREFIX)) return { family: "doomed" };
  const pr = reviewPullRequest(parts[0]);
  if (pr !== null) return { family: "review", pr };
  const prefix = FIXTURE_PREFIXES.find((candidate) => parts[0].startsWith(candidate) && parts[0].length > candidate.length);
  return prefix === undefined ? { family: "unknown" } : { family: "fixture", prefix };
}

/**
 * The sessions this very process must never sweep. `CLAUDE_CODE_SESSION_ID` is set in the environment of
 * every process a session spawns and carries the CURRENT uuid -- the one the session is writing -- where
 * the live `claude` process's own argv carries only the stale uuid it was resumed with.
 *
 * @param env @returns {Set<string>}
 */
export function selfSessions(env: NodeJS.ProcessEnv): Set<string> {
  const own = env.CLAUDE_CODE_SESSION_ID;
  return new Set(own !== undefined && UUID.test(own) ? [own] : []);
}
