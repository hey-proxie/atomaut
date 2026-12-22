/**
 * Split out of `src/prune-tmp.ts` so every part stays within 500 lines (max-lines burndown, module 39 declarations).,Moved: CALLER, DOOMED_PREFIX, FIXTURE_PREFIXES, Family, MAX_REMOVALS_PER_RUN, MS_PER_HOUR, OPEN_PR_LIMIT, PAUSE_BETWEEN_REMOVALS_MS, REVIEW_PREFIXES, RemovalBudget, boundSocketPaths, boundedAt, childNames, claimOnTrees, cliFamilies, directChildren, doomedPaths, heldEntries, markDoomed, namesIn, newestBelow, newestMtimeMs, openFdTargets, processStrings, relativeUnder, removeContained, removeDoomedContained, removeEntry, removeFromLeaves, removePath, removeRecorded, removeTree, renamedFirst, reviewPullRequest, settledBecause, statIfPresent, topEntries, youngAgedReason, youngByItself. The reasoning each declaration carries moved with it.
 */
// @ts-check

import {
  readdirSync, readFileSync, lstatSync, readlinkSync, renameSync, rmdirSync, statSync,
  unlinkSync,
} from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import { worktreeOwner } from "./worktree-owner.ts";
import {
  claimRefusal, nestedWorktrees, recordRemoval, worktreeBranch,
} from "./worktree-removal.ts";

/**
 * How long after its newest write a path stops counting as somebody's current work.
 *
 * TWENTY-FOUR HOURS, AND THE WINDOW IS DOING REAL WORK HERE rather than being a formality. `prune-
 * worktrees.mjs` can afford ten minutes because `heldByOwner` carries the fact its window cannot; this
 * file has no such second signal for a LIVE SESSION THAT HAPPENS TO HOLD NO SUBPROCESS AND NO OPEN
 * HANDLE. Measured 2026-09-23: of eight live workspaces, only three had a subprocess whose environment
 * named their current uuid, and only one of the remaining current scratchpads was held open by anything.
 * An org session is idle between wakes by design (#2020's finding, one layer out), so the window has to
 * span a wake gap or it calls a waiting session cold.
 *
 * NAMED FAILURE MODE: a session woken less often than this, that writes nothing to its scratchpad and
 * spawns nothing for a whole day, is invisible to all four authorities and could be pruned. Twenty-four
 * hours is three times the 7-9h coldness measured on the six live processes, which is the margin bought.
 *
 * WHAT MOVING IT COSTS, measured on the host population the same day, so the next reader can price a
 * change rather than argue it: older than 24h is 698 scratchpads / 6,449 MB of the 1,009 / 6,931 MB
 * present; older than 48h is 439 / 2,181 MB. The two largest dead scratchpads (3.5G and 1.1G together)
 * sit between those two marks, so DOUBLING THE WINDOW GIVES UP TWO THIRDS OF THE SPACE. That is the
 * trade, and it is why widening is a decision rather than a tidy-up.
 */
export const MS_PER_HOUR = 60 * 60 * 1000;

/** What the removal log names as the asker. */
const CALLER = "prune-tmp.ts";

/**
 * THE BUDGET OF ONE RUN, counted in filesystem removals (a file, or a directory once it is empty). Three hundred is "a few hundred"
 * (chairman, 2026-10-06): small enough that one run cannot hold a directory's dentry lock for the 26 s the lockup began with, and
 * large enough that a one-minute timer clears ~430k entries a day. A tree that does not fit in what is left of the budget is
 * stopped at a leaf and finished by the next run.
 */
export const MAX_REMOVALS_PER_RUN = 300;

/** The pause after EACH removal, so the kernel's dentry work is spread over the run instead of arriving as one burst. */
export const PAUSE_BETWEEN_REMOVALS_MS = 20;

/**
 * The directory-name prefixes the test fixtures on this host make directly under `/tmp` (`mkdtemp(join(tmpdir(), "<prefix>"))`),
 * each read off the host's measured pile AND found in the file that makes it (a test, or the source it calls), of a repository on this host, so a name here is a fixture and
 * not a guess. The first seven are the ones #3848 names; the rest of the first group are the next largest on 2026-10-06. The groups
 * after it were read off the pile of 2026-10-17 (A11-60), one group per repository that makes them, each naming the file that makes it.
 * A fixture family not listed is UNRECOGNISED and left alone: the private TMPDIR of #3854 is what stops the long tail, this list is
 * only what clears the pile.
 */
export const FIXTURE_PREFIXES = [
  "verify-stamp-test-", "pr-review-verdict-", "host-units-", "ingest-state-", "closes-check-", "trace-weekly-", "prune-tmp-fixture-",
  "org-retro-", "watch-cli-", "gh-wrapper-render-", "gh-calls-", "trace-publish-", "close-rows-full-form-", "removal-log-",
  "review-removal-log-", "dora-resumes-",
  // atomaut: `src/packaging/installed-layout.test.ts`, `src/engineer-route.test.ts`, `src/triage-route.test.ts`, `src/outside-nightly.test.ts`
  // (which makes `outside-nightly-${name}-`, and the two names on this host are `project` and `stub`)
  "installed-layout-", "engineer-route-", "triage-route-", "outside-nightly-project-", "outside-nightly-stub-",
  // control: `src/control-owned/patch-playbook.test.ts`, `src/control-host-install-checkout.test.ts`
  "patch-target-", "patch-verdict-", "patch-vars-", "patch-stage-", "patch-naming-", "control-host-run-",
  // the `packages/` monorepo: `packages/control/src/layer-checkouts.ts`, `packages/guards/src/ci-agreement-step-cancelled.test.ts`,
  // `packages/guards/src/ci-poll-retries-5xx.test.ts`, `scripts/refusal-owners-are-open.test.ts`,
  // `packages/guards/src/verify-present-agent-org.test.ts`, `packages/cli/src/action/urls-input.test.ts`,
  // `packages/guards/src/consumer-gate-pin-needed.test.ts`
  "provision-role-", "agreement-", "poll-5xx-", "refusal-owners-step-", "verify-present-agent-org-",
  "urls-input-", "consumer-gate-pin-remote-",
  // lab: `scripts/corpus-release.ts`, `src/packaging/auto-arm-cross-repo-red.test.ts`. Its `src/packaging/refusal-owners-are-open.test.ts` makes
  // the refusal-owners-step prefix above too, with the `packages/` monorepo.
  "corpus-verify-", "auto-arm-cross-repo-",
  // screenreader-worker: `src/screenreader-defaults.test.ts`. `nvda-zip-` also takes the `nvda-zip-empty-` directories, whose name is `nvda-zip-` then `empty-`.
  "nvda-spec-", "nvda-zip-", "nvda-nospec-",
];

/**
 * The name a fixture directory is RENAMED to before its removal starts. A rename is one atomic call, and what it buys is a STATE:
 * a tree half-removed by a run that was killed, or that spent its budget, no longer looks young (removing its children refreshed its
 * mtime) and no longer carries a fixture name, so the next run finds it by this prefix alone and finishes it, whatever its age.
 */
export const DOOMED_PREFIX = ".prune-tmp-doomed-";

/**
 * The review-family prefixes, LONGEST-MATCH FIRST, because the order is load-bearing.
 *
 * `rv2-` is reviewer-2's prefix, so `rv2-1554-corpus.mjs.orig` is pull request 1554 and NOT pull request
 * 2 -- which is what a naive leading-digit read gives, and which would compare the leftovers of a live
 * reviewer against the state of an ancient pull request. `npm-cache-rv2-2184` is the same trap nested one
 * deeper. Every spelling here was read off the host rather than imagined; `prune-tmp.test.ts` pins the
 * ambiguous pair by name.
 */
export const REVIEW_PREFIXES = [
  "npm-cache-rv2-", "npm-cache-", "reviewer-source-", "review-base-", "rv2-", "rv-", "rv",
];

export type Family = { family: "review", pr: number } | { family: "scratchpad", session: string, project: string } | { family: "fixture", prefix: string } | { family: "doomed" } | { family: "aged" } | { family: "unknown" };

/**
 * How many pull requests `openPullRequests` will ask for. A listing that comes back AT the limit has been
 * truncated, and a truncated open list reads a still-open pull request as closed -- which is the one
 * mistake this authority exists to prevent. So the limit is far above any plausible open count and
 * reaching it is an error rather than an answer.
 */
export const OPEN_PR_LIMIT = 300;

/** How many removals a run has left: each removal, and each path a dry run lists, spends one. */
export class RemovalBudget {
  #left: number;

  constructor(left: number) {
    this.#left = left;
  }

  /** Whether nothing is left to spend. */
  isSpent(): boolean {
    return this.#left <= 0;
  }

  /** Spends one removal. */
  spend(): void {
    this.#left -= 1;
  }
}

/**
 * The pull request number a review-family name carries, or `null` when the name is not one.
 * @param name @returns {number | null}
 */
export function reviewPullRequest(name: string): number | null {
  for (const prefix of REVIEW_PREFIXES) {
    if (!name.startsWith(prefix)) continue;
    const digits = /^\d+/.exec(name.slice(prefix.length));
    // A prefix with no number behind it names no pull request, so nothing can say whether it is finished.
    if (digits !== null) return Number(digits[0]);
  }
  return null;
}

/** The one sentence every young aged entry is refused with, so thousands of them tally as one line. @param {number} windowMs @returns {string} */
export function youngAgedReason(windowMs: number): string {
  return `written less than ${(windowMs / MS_PER_HOUR).toFixed(1)}h ago, so a run may still be using it`;
}

/** @param family @returns {string} */
export function settledBecause(family: Family): string {
  if (family.family === "review") return `pull request #${family.pr} is closed`;
  if (family.family === "aged") return "the agent user's own, and no process holds it";
  return family.family === "fixture" ? `a ${family.prefix}* test fixture no process holds` : "no live session claims it";
}

/**
 * The newest mtime anywhere in the top two levels of `path`, or `"unknown"` when it cannot be read.
 *
 * TWO LEVELS RATHER THAN THE DIRECTORY ITSELF, because the directory's own mtime UNDERSTATES liveness and
 * was measured doing so: the live session `e624ede0…` had a top-level mtime of 13:00 while its own
 * `tasks/` directory inside it read 21:56 -- nearly nine hours of a session working, invisible to a
 * `stat` of the entry. Same shape as `recentGitActivity` taking the newest of `index`/`HEAD`/`logs/HEAD`
 * rather than one of them.
 *
 * Bounded at two levels rather than walked: the population is ~1,300 entries on a RAM-backed filesystem
 * every session shares, and every observed liveness marker (`tasks/`, `scratchpad/`) sits at that depth.
 *
 * @param path @returns {number | "unknown"}
 */
export function newestMtimeMs(path: string): number | "unknown" {
  let top: import("node:fs").Stats;
  // `lstat`, so a symlink directly under the root is aged by the link itself: following it reads the target's time (a young target hides an old link) and a dangling one is unreadable for ever.
  try { top = lstatSync(path); } catch { return "unknown"; }
  if (!top.isDirectory()) return top.mtimeMs;
  return newestBelow(path, top.mtimeMs, 2);
}

/**
 * `newest`, raised by every entry `levels` deep below `dir`, or `"unknown"` when ANY directory or entry there cannot be read. An unreadable activity marker is not an absent one: a
 * session's `tasks/` that cannot be listed may be the very thing written an hour ago, so the age is not known and the caller refuses. An entry that is GONE (removed under us) is
 * the ordinary case on a busy `/tmp` and counts for nothing.
 * @param dir @param {number} newest @param {number} levels @returns {number | "unknown"}
 */
function newestBelow(dir: string, newest: number, levels: number): number | "unknown" {
  if (levels === 0) return newest;
  const names = namesIn(dir);
  if (names === "unknown") return "unknown";
  let latest = newest;
  for (const name of names) {
    const child = join(dir, name);
    const stat = statIfPresent(child);
    if (stat === "unknown") return "unknown";
    if (stat === null) continue;
    latest = Math.max(latest, stat.mtimeMs);
    if (!stat.isDirectory()) continue;
    const deeper = newestBelow(child, latest, levels - 1);
    if (deeper === "unknown") return "unknown";
    latest = deeper;
  }
  return latest;
}

/** The names in `dir`: `[]` when it is gone, `"unknown"` for any other failure to list it. @param {string} dir @returns {string[] | "unknown"} */
function namesIn(dir: string): string[] | "unknown" {
  try { return readdirSync(dir); } catch (error) { return (error as NodeJS.ErrnoException).code === "ENOENT" ? [] : "unknown"; }
}

/** The stat of `path` (a symlink followed), `null` when it is gone, `"unknown"` for any other failure. @param {string} path @returns {import("node:fs").Stats | null | "unknown"} */
function statIfPresent(path: string): import("node:fs").Stats | null | "unknown" {
  try { return statSync(path); } catch (error) { return (error as NodeJS.ErrnoException).code === "ENOENT" ? null : "unknown"; }
}

/**
 * #2782: the first refusal among the worktrees a path holds, by the ROW's claim. A path holding none has no claim to read.
 * @param path @param {typeof claimRefusal} claim
 * @returns
 */
export function claimOnTrees(path: string, claim: typeof claimRefusal): { refused: false; } | { refused: true; reason: string; } {
  for (const tree of nestedWorktrees(path)) {
    const refusal = claim({ path: tree, branch: worktreeBranch(tree) });
    if (refusal.refused) return refusal;
  }
  return { refused: false };
}

/**
 * #2782: {@link removePath} with its line -- `removing` BEFORE the delete, `removed` or `failed` after -- naming every worktree
 * inside the path and what its owner file read. A line that cannot be written is a removal that does not happen. A fixture is
 * RENAMED to `DOOMED_PREFIX` first (see there), and `path` in the answer is where the tree stands now.
 * @param path the path to remove
 * @param tmpRoot the temp root the path must be under
 * @param deps the removal, the log and the family this makes
 * @param deps.remove the call that removes the tree, the default unless given
 * @param deps.record the removal log's writer
 * @param deps.family the path's family, as `Family` names it
 * @returns
 */
export function removeRecorded(path: string, tmpRoot: string, { remove, record, family }: { remove: (path: string) => void | boolean; record: typeof recordRemoval; family: Family["family"]; }): { failure: string | null; finished: boolean; path: string; } {
  const trees = nestedWorktrees(path);
  const line = { path, caller: CALLER, reason: "a classified leftover no live session claims",
    detail: trees.length > 0 ? `holds worktree(s): ${trees.join(", ")}` : undefined };
  try {
    record({ ...line, event: "removing", owner: trees.map((tree) => `${tree}=${worktreeOwner(tree)}`).join(" ") || null });
  } catch (cause) {
    return { failure: `the removal log could not be written, so nothing was removed (#2782): ${(cause as Error).message}`,
      finished: false, path };
  }
  const outcome = renamedFirst(path, family) ? removeDoomedContained(path, tmpRoot, remove) : removeContained(path, tmpRoot, remove);
  // `partial` is not a log event: the tree is still there, and the next run writes its own `removing` for it.
  if (outcome.failure !== null || outcome.finished) {
    record({ ...line, event: outcome.failure === null ? "removed" : "failed", detail: outcome.failure ?? line.detail });
  }
  return outcome;
}

/** Whether a tree is marked with {@link DOOMED_PREFIX} before its removal: a fixture, and an aged DIRECTORY (a file goes in the one call, so there is no half-removed state to find). */
function renamedFirst(path: string, family: Family["family"]): boolean {
  if (family === "fixture") return true;
  try { return family === "aged" && lstatSync(path).isDirectory(); } catch { return false; }
}

/**
 * Removes one classified path, or names why it could not be. Re-checks containment at the point of the
 * DELETE rather than trusting that the walk produced it: this is the only line in the file that destroys
 * anything, and the check costs nothing beside it.
 *
 * EXPORTED FOR ITS OWN TEST, because it cannot be reached through `pruneTmp` -- `classifyEntry` already
 * refuses anything outside the root, so no walk can hand this function a path to refuse. A guard with no
 * reachable state is a guard nothing can prove bites: dropping it went UNNOTICED by the whole suite when
 * it was mutated away (2026-09-23, the one survivor of fifteen), and that is the fact that put this line
 * here rather than a belief that it is obviously correct.
 *
 * @param path @param {string} tmpRoot @param {((path: string) => void | boolean) | undefined} [remove]
 * @returns the failure, or `null` on success
 */
export function removePath(path: string, tmpRoot: string, remove?: ((path: string) => void | boolean) | undefined): string | null {
  return removeContained(path, tmpRoot, remove).failure;
}

/**
 * {@link removePath}'s body, answering whether the tree is gone and where it now stands as well.
 * @param path @param {string} tmpRoot @param {((path: string) => void | boolean) | undefined} remove
 * @returns
 */
function removeContained(path: string, tmpRoot: string, remove: ((path: string) => void | boolean) | undefined): { failure: string | null; finished: boolean; path: string; } {
  return removeTree(path, tmpRoot, remove, () => path);
}

/** {@link removeContained} for a fixture: the tree is renamed to `DOOMED_PREFIX` first, so a half-removed one is findable. */
function removeDoomedContained(path: string, tmpRoot: string, remove: ((path: string) => void | boolean) | undefined): { failure: string | null; finished: boolean; path: string; } {
  return removeTree(path, tmpRoot, remove, () => markDoomed(path));
}

/** The body both removals share. `takeTarget` says where the tree is removed from, which is the path itself or the renamed one. */
function removeTree(path: string, tmpRoot: string, remove: ((path: string) => void | boolean) | undefined, takeTarget: () => string): { failure: string | null; finished: boolean; path: string; } {
  if (relativeUnder(path, tmpRoot) === null) {
    return { failure: `refused at the delete: ${path} is not under ${tmpRoot}`, finished: false, path };
  }
  let target = path;
  try {
    target = takeTarget();
    // `remove` walks a tree from its leaves and unlinks a symlink rather than following it, which matters here: a worktree's
    // `node_modules` is a SYMLINK into the primary checkout, and a recursive delete that followed one
    // would empty the primary (`prune-worktrees.ts`, #2012, reproduced with content behind the link).
    const finished = (remove ?? ((entry) => removeFromLeaves(entry, new RemovalBudget(Infinity), () => {})))(target) !== false;
    return { failure: null, finished, path: target };
  } catch (error) {
    return { failure: (error as Error).message, finished: false, path: target };
  }
}

/** `absolutePath` relative to `tmpRoot`, or `null` when it is not under it at all.
 * @param absolutePath @param {string} tmpRoot @returns {string | null} */
export function relativeUnder(absolutePath: string, tmpRoot: string): string | null {
  const root = tmpRoot.endsWith(sep) ? tmpRoot : tmpRoot + sep;
  if (!absolutePath.startsWith(root)) return null;
  const relative = absolutePath.slice(root.length);
  return relative.split("/").includes("..") ? null : relative;
}

/** One atomic rename, which is what makes a half-removed tree findable. @param {string} path @returns {string} where it now stands */
function markDoomed(path: string): string {
  const doomed = join(dirname(path), DOOMED_PREFIX + basename(path));
  renameSync(path, doomed);
  return doomed;
}

/**
 * Removes `path` from its leaves, ONE ENTRY PER CALL -- never a recursive delete of the whole tree, because the incident (#3846) was
 * a single `rmdir` over a very large tree that held a CPU for 26 s. Each removal takes one unit of `budget` and is followed by a pause;
 * when the budget is spent the walk stops at a leaf and answers `false`, and what is left is a smaller tree for the next run.
 *
 * @param path @param {RemovalBudget} budget @param {(ms: number) => void} pause
 * @returns whether the tree is gone
 */
export function removeFromLeaves(path: string, budget: RemovalBudget, pause: (ms: number) => void): boolean {
  if (!lstatSync(path).isDirectory()) return removeEntry(() => unlinkSync(path), budget, pause);
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    // `isDirectory` on a Dirent is false for a symlink, so a link is unlinked and never walked.
    const done = entry.isDirectory() ? removeFromLeaves(child, budget, pause) : removeEntry(() => unlinkSync(child), budget, pause);
    if (!done) return false;
  }
  return removeEntry(() => rmdirSync(path), budget, pause);
}

/** One removal call, or `false` when the budget has none left. @param {() => void} call @param {RemovalBudget} budget @param {(ms: number) => void} pause */
function removeEntry(call: () => void, budget: RemovalBudget, pause: (ms: number) => void) {
  if (budget.isSpent()) return false;
  budget.spend();
  call();
  pause(PAUSE_BETWEEN_REMOVALS_MS);
  return true;
}

/**
 * The families a run walks. `--timer` is the minute timer's set (A11-348): the fixtures, the trees a killed run left, and the aged entries -- every one a thing
 * nobody's current work can be in once it is a day cold and no process holds it. `--fixtures-only` is the narrower set the timer ran before. Neither flag: every family.
 * @param argv @returns {Family["family"][] | undefined}
 */
export function cliFamilies(argv: string[]): Family["family"][] | undefined {
  if (argv.includes("--timer")) return ["fixture", "doomed", "aged"];
  return argv.includes("--fixtures-only") ? ["fixture", "doomed"] : undefined;
}

/** Whether the path's own modification time is inside `windowMs` of `now`. `false` when it cannot be read: that case is the classifier's to refuse, with its reason.
 * @param path @param {number} now @param {number} windowMs @returns {boolean} */
export function youngByItself(path: string, now: number, windowMs: number): boolean {
  try { return now - lstatSync(path).mtimeMs < windowMs; } catch { return false; }
}

/**
 * Every string a running process could be naming a path in: its open fds, its cwd, its argv and its
 * environment. Returns `"unknown"` when `/proc` itself cannot be listed, because "no process holds
 * anything" and "I could not look" must not be the same answer.
 *
 * A process that disappears mid-read, or belongs to another user, contributes nothing and is not an
 * error -- that is the ordinary case on a shared host, not a failure to look.
 *
 * @param procRoot @returns {string[] | "unknown"}
 */
export function processStrings(procRoot: string = "/proc"): string[] | "unknown" {
  let pids: string[];
  try {
    pids = readdirSync(procRoot).filter((entry) => /^\d+$/.test(entry));
  } catch {
    return "unknown";
  }
  const strings: string[] = [];
  for (const pid of pids) {
    const dir = join(procRoot, pid);
    ["cmdline", "environ"].forEach((name) => {
      try { strings.push(readFileSync(join(dir, name), "utf8").split("\0").join(" ")); } catch { /* gone or not ours */ }
    });
    // `cwd` and `exe`: a daemon started as `./server` from /tmp/x that then moved away is still running that file.
    ["cwd", "exe"].forEach((link) => {
      try { strings.push(readlinkSync(join(dir, link))); } catch { /* gone or not ours */ }
    });
    strings.push(...openFdTargets(join(dir, "fd")));
  }
  const sockets = boundSocketPaths(join(procRoot, "net", "unix"));
  // A table that cannot be read is "I could not look", not "no socket is bound": the same answer as an unlistable /proc.
  if (sockets === "unknown") return "unknown";
  strings.push(...sockets);
  return strings;
}

/**
 * The filesystem paths a unix socket is bound to, from `/proc/net/unix` (its last column, after the seven the kernel always prints). A LISTENING SOCKET IS NOT
 * A PATH IN ANY PROCESS'S FD LIST (`readlink` of its fd reads `socket:[inode]`), so a server whose socket sits in `/tmp/qs-AbC123/s` or `/tmp/codex-daemon-1000/<hash>`
 * names that directory nowhere the other four reads look, and an age check alone would remove the directory from under it and leave a live server nobody can reach.
 * `"unknown"` when the table cannot be read: with no table, a directory holding a live socket reads as unheld, and the age check alone would remove it.
 * @param table @returns {string[] | "unknown"}
 */
function boundSocketPaths(table: string): string[] | "unknown" {
  try {
    return readFileSync(table, "utf8").split("\n").slice(1).map((line) => line.trim().split(/\s+/)[7]).filter((path): path is string => path !== undefined && path.startsWith("/"));
  } catch {
    return "unknown";
  }
}

/** Where every open fd of one process points. `[]` when the directory is gone or not ours.
 * @param fdDir @returns {string[]} */
function openFdTargets(fdDir: string): string[] {
  const targets: string[] = [];
  let entries;
  try { entries = readdirSync(fdDir); } catch { return targets; }
  for (const entry of entries) {
    try { targets.push(readlinkSync(join(fdDir, entry))); } catch { /* fd closed between the two calls */ }
  }
  return targets;
}

/**
 * The classified entries any running process names, as ABSOLUTE paths of the entries themselves.
 *
 * SUBSTRING, NOT PREFIX, and deliberately the conservative direction. An fd or a cwd is a resolved path
 * and a prefix test would do; an argv or an environment is arbitrary text that may carry the path as
 * `--out=/tmp/rv-2087-x/a` or inside a whole shell script. A substring match therefore refuses MORE than
 * it must -- a process merely mentioning a path holds it, by this reading -- and every extra refusal is a
 * path left on disk, which is the side this file errs towards.
 *
 * The sweep's own process is included on purpose: its environment carries `CLAUDE_CODE_SESSION_ID`, and
 * refusing the scratchpad it is standing in is the point rather than an accident.
 *
 * @param entryPaths absolute paths to test
 * @param strings from `processStrings`
 * @returns
 */
export function heldEntries(entryPaths: string[], strings: string[] | "unknown"): Set<string> | "unknown" {
  if (strings === "unknown") return "unknown";
  const held: Set<string> = new Set();
  for (const path of entryPaths) {
    // The boundary matters: `/tmp/rv-21` must not be held by a process naming `/tmp/rv-210`.
    if (strings.some((text) => text.includes(path) && boundedAt(text, path))) held.add(path);
  }
  return held;
}

/** Whether every occurrence of `path` in `text` ends at a path boundary rather than mid-name.
 * @param text @param {string} path @returns {boolean} */
function boundedAt(text: string, path: string): boolean {
  for (let at = text.indexOf(path); at !== -1; at = text.indexOf(path, at + 1)) {
    const next = text[at + path.length];
    if (next === undefined || next === "/" || !/[A-Za-z0-9._-]/.test(next)) return true;
  }
  return false;
}

/** @param dir @returns {string[]} */
export function childNames(dir: string): string[] {
  try { return readdirSync(dir); } catch { return []; }
}

/** The trees an earlier run began removing and did not finish, which are the first thing the next run does. @param {string} tmpRoot @param {import("node:fs").Dirent[]} [top] @returns {string[]} */
export function doomedPaths(tmpRoot: string, top: import("node:fs").Dirent[] = topEntries(tmpRoot) ?? []): string[] {
  return directChildren(tmpRoot, top, (name) => name.startsWith(DOOMED_PREFIX));
}

/**
 * The entries directly under `tmpRoot`, read ONCE per run: the three lists above and the `tmp-entries:` reading all come from this one
 * `readdir` of a directory that held 123,850 entries (#3846), so the count costs no second walk. `null` is a directory that could not be
 * read, which is not the same claim as an empty one.
 * @param tmpRoot @returns {import("node:fs").Dirent[] | null}
 */
export function topEntries(tmpRoot: string): import("node:fs").Dirent[] | null {
  try { return readdirSync(tmpRoot, { withFileTypes: true }); } catch { return null; }
}

/** @param tmpRoot @param {import("node:fs").Dirent[]} top @param {(name: string) => boolean} wanted @returns {string[]} */
export function directChildren(tmpRoot: string, top: import("node:fs").Dirent[], wanted: (name: string) => boolean): string[] {
  return top.filter((entry) => entry.isDirectory() && wanted(entry.name)).map((entry) => join(tmpRoot, entry.name)).sort();
}
