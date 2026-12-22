// @ts-check
// command: classify every /tmp entry this host leaks, and remove only the ones an authority calls dead
//
// `/tmp` ON THE AGENTS HOST IS A 16G RAM-BACKED tmpfs, AND THE RESOURCE THAT RUNS OUT IS RAM. It reached
// 80% (3.1G free) on 2026-09-23T14:2xZ and a write failed with `disk quota exceeded`; the root disk was
// 47% at the same moment, so anything watching DISK saw nothing. The chairman cleared ~2.5G by hand. That
// hand pass is what does not scale, and it is why this file exists rather than a cleanup (#2166).
//
// THE NAMING IS THE WHOLE TRAP, AND IT IS WHY THIS IS A CLASSIFIER RATHER THAN A GLOB. The obvious
// remedy -- a sweep keyed to `rv-*`, which is what the hand cleanup implies -- sees 3 of 240 review
// leftovers and NONE of the 6.2G of dead session scratchpads that actually filled the tmpfs. Measured on
// the host at `d9521699e`, 2026-09-23T20:5xZ: 297 review-family entries under six different spellings,
// 1,009 session scratchpads totalling 6,931 MB. A leak measured by one spelling is not the same thing as
// a leak (#2146's lesson, arriving through a different door).
//
// A THIRD FAMILY IS THE ONE THAT FILLED THE DISK, AND A TIMER NOW RUNS THIS (#3849, incident #3846). On 2026-10-06 `/tmp` held
// 121,411 entries, all but a few thousand of them test fixtures that were made and never removed, and the host's soft lockup
// was an `rmdir` over a directory that size. So the sweep is now a JANITOR, not a report: `tmp-prune.timer` runs it every minute
// as `Nice=19` / `IOSchedulingClass=idle`, and it does a SMALL amount of work per run -- `MAX_REMOVALS_PER_RUN` filesystem
// entries, a pause after each, and never one `rm -r` of a tree. The pile is cleared by that same code over its first runs, not
// by a one-off script, so what removes 121k entries gently is what keeps it from growing back.
//
// TWO FAMILIES WERE CLASSIFIED FIRST, AND EVERYTHING ELSE IS NAMED AS UNRECOGNISED RATHER THAN GUESSED AT:
//   - REVIEW LEFTOVERS, direct children of `/tmp`, carrying a pull request number in the name under six
//     observed spellings (`rv<n>…`, `rv-<n>…`, `rv2-<n>…`, `review-base-<n>`, `reviewer-source-<n>`,
//     `npm-cache-<n>`, `npm-cache-rv2-<n>`). Removable only when that pull request is CLOSED.
//   - SESSION SCRATCHPADS at `/tmp/claude-1000/<project>/<session-uuid>`. Removable only when no
//     authority below can find a live session behind the uuid.
// A FOURTH, THE AGED FAMILY, IS THE ONLY ONE NAMED BY WHAT IT IS RATHER THAN BY HOW IT IS CALLED (A11-348). On 2026-10-27 `/tmp` held 1,738 entries and the
// board asked a person, because the workers' logs, body files and `a11-<n>-*` scratch directories belong to none of the families above and "unrecognised" is not
// removable. A run that is handed the user it sweeps for (`uid`, the process's own) reads any other direct child of `/tmp` as aged: removable when that user owns it,
// nothing in its top two levels has been written for 24 hours, and no process holds it. `claude-1000` is excluded (see `agedFamilyOf`). Without a `uid` the
// stance above stands: a name from no family is unrecognised.
//
// `classifyEntry` answers for ANY path handed to it, including one in neither family -- that answer is a
// REFUSAL naming the path as unrecognised, never a silent skip and never a removal. The sweep walks only
// the two families, because `/tmp` held 40,116 entries at the same measurement and this tool does not
// claim to know what `board.json` (168M) or `tsx-1000` (141M) are for.
//
// ## Liveness cannot be read off a session list, and the trap is measured
//
// `herdr --session org workspace list` returns `label`, `workspace_id` and `agent_status` -- and NO session
// uuid. It answers "which sessions are alive", never "which scratchpad is theirs". Worse, every live
// `claude` process runs `claude --resume <uuid>` holding `<that uuid>/tasks` open, and that uuid is the one
// it STARTED with: `prompt:session`/`wake.ts` clear before every order, and a clear mints a NEW uuid and a
// NEW scratchpad. Measured 2026-09-23T21:5xZ on this host: six live `claude` processes, every argv uuid
// 7-9h cold, while the uuid each of those sessions is actually WRITING is named by no process at all.
//
// **So a sweep keyed on "is this uuid live" preserves the dead uuids and deletes the live ones, including
// its own.** That is the failure this file's refusals exist to prevent, and it is why there are four of
// them rather than one:
//
//   1. SELF -- `CLAUDE_CODE_SESSION_ID` is set in the environment of every process a session spawns, and it
//      carries the CURRENT uuid rather than the resumed one (measured: three live subprocesses read
//      `14cd3061…`, `5913388d…`, `d66ddfbe…`, none of which appears in any argv). A sweep run by a session
//      therefore knows its own scratchpad, which is the one thing a naive sweep deletes first.
//   2. HELD -- any running process naming the path in an open fd, its cwd, its argv or its environment.
//      This is what catches the six resumed uuids, and it caught a live `/bin/bash` running a script FROM
//      inside a scratchpad.
//   3. OPEN PULL REQUEST -- a review leftover whose pull request is still open is somebody's current work.
//   4. RECENT WRITES -- the window below, which is the only authority that can see a live session holding
//      no subprocess and no open handle. It is load-bearing for exactly that case, so it is generous.
//
// Each is a REFUSAL WITH A REASON, printed against the path. A refusal nobody can read is the same defect
// as no refusal at all -- that is the report's whole job.
//
// ## Nothing here can tell you a refusal did not happen, so read this back per PATH
//
// #2012 measured a would-remove COUNT reading 79 before a change and 79 after it, with different
// membership, because the population moves between runs minutes apart. Both populations here move faster
// than that: a scratchpad is minted on every clear. So `prune-tmp.test.ts` reads this back by calling
// `classifyEntry` on a NAMED path and quoting its reason, never by watching a total, and the CLI prints
// the reason beside every path for the same reason.
import { existsSync } from "node:fs";
// RELATIVE rather than `@a11ign/screenreader-fleet/cli-flags` for the reason `prune-worktrees.ts` records:
// files in this package run before `pnpm install`, where a package specifier dies.
import { refuseUnknownFlags } from "./lib/cli-flags.ts";

async function main() {
  refuseUnknownFlags(["--apply", "--tmp", "--fixtures-only", "--timer"],
    { entry: import.meta.url, command: "node packages/agent-org/src/prune-tmp.ts" });
  // THE DEFAULT IS THE LISTING, for the reason `prune-worktrees.ts` paid for: a command whose name reads
  // as a report, on a host with eight live sessions, is one somebody runs to LOOK. There is deliberately
  // no timer for the REVIEW and SCRATCHPAD families -- #2166 puts that decision one cycle after the named list, which is
  // the precedent #2012/#2146 set. The timer (#3849) passes `--timer`: a test fixture is made by this repository's own tests,
  // so nobody's current work lives in one, and an entry the agent user owns that nothing has written for a day and no process holds (A11-348) is cold by the same
  // reading. Those, with the unfinished trees, are the families it may remove unannounced.
  const dryRun = !process.argv.includes("--apply");
  const tmpRoot = process.argv.find((a) => a.startsWith("--tmp="))?.slice("--tmp=".length) ?? "/tmp";
  if (!existsSync(tmpRoot)) throw new Error(`prune-tmp: ${tmpRoot} does not exist -- nothing was read or written`);
  const families = cliFamilies(process.argv);
  const report = pruneTmp(tmpRoot, { dryRun, families });
  process.stdout.write((dryRun ? formatDryRunReport(report) : formatAppliedReport(report)) + "\n");
}

import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";
import { cliFamilies } from "./prune-tmp-m1.ts";
import { formatAppliedReport, formatDryRunReport, pruneTmp } from "./prune-tmp-m2.ts";
export { ACTIVITY_WINDOW_MS, FIXTURE_WINDOW_MS, MAX_EXAMINED_PER_RUN, MAX_RUN_MS, SCRATCHPAD_ROOT, agedFamilyOf, agedPaths, classifyEntry, familyOf, fixturePaths, formatAppliedReport, formatDryRunReport, openPullRequests, pruneTmp, selfSessions, sweepablePaths } from "./prune-tmp-m2.ts";
export type { Authorities, PathStatus, PruneReport, Verdict } from "./prune-tmp-m2.ts";
export { DOOMED_PREFIX, FIXTURE_PREFIXES, MAX_REMOVALS_PER_RUN, PAUSE_BETWEEN_REMOVALS_MS, REVIEW_PREFIXES, RemovalBudget, cliFamilies, doomedPaths, heldEntries, newestMtimeMs, processStrings, removeFromLeaves, removePath } from "./prune-tmp-m1.ts";
export type { Family } from "./prune-tmp-m1.ts";
if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  main();
}
