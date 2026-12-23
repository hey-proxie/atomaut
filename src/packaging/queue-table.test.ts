/**
 * Every test here drives a pure function or passes its own injected `run` to a fetcher, so nothing in this file calls the real `gh` or `git` wrappers, which the same module declares.
 * The budget is read from the response headers, because `gh api rate_limit` reports zero used for these tokens and fails exactly when a pool is exhausted.
 * The merge-commit check population reads each merge commit's own checks, since a PR's head sha never matches it and post-merge workflows attach only there.
 * CANCELLED is not red because `ci.yml`'s cancel-in-progress supersedes a run with the next one on the same ref.
 * Required checks are read through the branch and the rulesets, never the admin-only protection endpoint, which a non-admin credential is refused with a 404.
 */
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: git
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { loadavg, tmpdir } from "node:os";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { prRow, nonSuccessByName, newestPerName, render, fetchRefs, renderStalled, windowOf,
  renderMergedChecks, STALL_MINUTES, EXIT, hostState, hostContention, reliefFor, topConsumers, isRed, renderBudget,
  fetchRemoteBranchesChecked, branchPrefixCensus, renderBranchPrefixes, apiBudget, ghHeaders, requiredContexts,
  openPRs, armedState, queueEntries, renderOpenPRs }
  from "../queue-table.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import type { FakeRowPull } from "../plugins/fakes/code-host-rows.ts";

afterEach(() => forgetActivation());

/** What `apiBudget` is handed as its `run`: the fake code host acts on its own state, so a read that reached it would be a read that bypassed the code host. */
const NO_RUN = (): string => {
  throw new Error("the fake code host acts on its own state: no run is made");
};

const NOW = new Date("2026-09-09T08:00:00Z");
/** A host with room, so tests about OTHER sections are not decided by section 5. */
const HOST_OK = { compressedMb: 2000, inactiveMb: 3000, freeMb: 180, pageouts: 1000,
  load: 2, gitProcesses: 3, worktrees: 12, topConsumers: null };
const pr = (over = {}) => ({
  number: 1, headRefName: "pm/x", headRefOid: "a".repeat(40), mergeStateStatus: "BLOCKED",
  armed: true, updatedAt: "2026-09-09T07:55:00Z", redChecks: [], ...over,
});

test("the owner comes from the branch PREFIX, and a prefixless branch says so rather than guessing", () => {
  assert.equal(prRow(pr({ headRefName: "dispatcher/x" }), 0, NOW).owner, "dispatcher");
  assert.equal(prRow(pr({ headRefName: "main" }), 0, NOW).owner, "(no prefix)");
});

test("behind=null survives to the row as null -- an unreadable count must not print as zero", () => {
  assert.equal(prRow(pr(), null, NOW).behind, null);
  assert.equal(prRow(pr(), 0, NOW).behind, 0);
});

test(`stalled means BEHIND and untouched for ${STALL_MINUTES}+ minutes -- neither alone`, () => {
  const idle = new Date(NOW.getTime() - (STALL_MINUTES + 5) * 60000).toISOString();
  assert.equal(prRow(pr({ updatedAt: idle }), 3, NOW).stalled, true, "behind and idle");
  assert.equal(prRow(pr({ updatedAt: idle }), 0, NOW).stalled, false, "idle but current is not stalled");
  assert.equal(prRow(pr(), 3, NOW).stalled, false, "behind but just pushed is waiting, not stalled");
});

test("MUTATION TARGET: SKIPPED and NEUTRAL are not red -- otherwise every path-filtered job reads as a "
  + "failure on every PR that did not touch its paths", () => {
  const { byName } = nonSuccessByName([{ number: 7, checks: [
    { name: "python", conclusion: "SKIPPED" }, { name: "docs", conclusion: "NEUTRAL" },
    { name: "gate", conclusion: "SUCCESS" }, { name: "audit", conclusion: "FAILURE" },
  ] }]);
  assert.deepEqual([...byName.keys()], ["audit"]);
});

test("section 4 counts BY NAME, so one check red on ten PRs and ten checks red on one PR differ", () => {
  const merged = [1, 2, 3].map((n) => ({ number: n, checks: [{ name: "audit", conclusion: "FAILURE" }] }));
  const { byName } = nonSuccessByName(merged);
  assert.deepEqual(byName.get("audit"), [1, 2, 3]);
});

test("a PR whose checks could not be read is NAMED, never counted as clean", () => {
  const { byName, unreadable } = nonSuccessByName([{ number: 9, checks: null }]);
  assert.equal(byName.size, 0);
  assert.deepEqual(unreadable, [9], "a table that omits what it could not read is worse than no table -- "
    + "the reader counts what is there");
});

test("newestPerName takes the NEWEST run of a name, never the first (#498/#500/#517/#582)", () => {
  const rollup = [
    { name: "gate", conclusion: "FAILURE", completedAt: "2026-09-09T07:00:00Z" },
    { name: "gate", conclusion: "SUCCESS", completedAt: "2026-09-09T07:30:00Z" },
  ];
  assert.equal(newestPerName(rollup)[0].conclusion, "SUCCESS");
  assert.equal(newestPerName([...rollup].reverse())[0].conclusion, "SUCCESS",
    "and the answer must not depend on the order GitHub happened to return them in");
});

test("an in-flight check reports the ZERO DATE and must not outrank a real completion", () => {
  const rollup = [
    { name: "gate", conclusion: "SUCCESS", completedAt: "2026-09-09T07:30:00Z" },
    { name: "gate", conclusion: "", completedAt: "0001-01-01T00:00:00Z", startedAt: "0001-01-01T00:00:00Z" },
  ];
  assert.equal(newestPerName(rollup)[0].conclusion, "SUCCESS");
});

test("STILL RUNNING IS NOT RED -- a table that shouts on every in-flight run is one people stop reading", () => {
  const running = render({ trunk: { sha: "a".repeat(40), runId: "1", status: "in_progress", conclusion: "" },
    prs: [], merged: [], now: NOW, required: [], host: HOST_OK });
  assert.match(running.text, /still running/);
  assert.doesNotMatch(running.text, /NOT GREEN/);
  const failed = render({ trunk: { sha: "a".repeat(40), runId: "1", status: "completed", conclusion: "failure" },
    prs: [], merged: [], now: NOW, required: [], host: HOST_OK });
  assert.match(failed.text, /NOT GREEN/);
});

test("ANTI-VACUITY: a section it could not read exits INCOMPLETE, never EXAMINED", () => {
  assert.equal(render({ trunk: null, prs: [], merged: [], now: NOW, required: [], host: HOST_OK }).code, EXIT.INCOMPLETE);
  assert.equal(render({ trunk: { sha: "a", runId: "1", status: "completed", conclusion: "success" },
    prs: null, merged: [], now: NOW, required: [], host: HOST_OK }).code, EXIT.INCOMPLETE);
  assert.equal(render({ trunk: { sha: "a", runId: "1", status: "completed", conclusion: "success" },
    prs: [], merged: null, now: NOW, required: [], host: HOST_OK }).code, EXIT.INCOMPLETE);
  assert.equal(render({ trunk: { sha: "a", runId: "1", status: "completed", conclusion: "success" },
    prs: [], merged: [], now: NOW, required: [], host: HOST_OK }).code, EXIT.EXAMINED);
});

test("all four sections are always printed, including the empty ones -- a section that vanishes when it "
  + "has nothing to say is indistinguishable from one that was dropped", () => {
  const { text } = render({ trunk: { sha: "a", runId: "1", status: "completed", conclusion: "success" },
    prs: [], merged: [], now: NOW, required: [], host: HOST_OK });
  for (const heading of ["1. TRUNK", "2. OPEN PRs", "3. STALLED", "4. NON-SUCCESS CHECKS"]) {
    assert.ok(text.includes(heading), `${heading} must always appear`);
  }
});

test("MUTATION TARGET: a FAILED fetch says so and exits INCOMPLETE -- every count would be unknown, not "
  + "zero", () => {
  const trunk = { sha: "a".repeat(40), runId: "1", status: "completed", conclusion: "success" };
  const stale = render({ trunk, prs: [], merged: [], now: NOW, fetched: false, required: [], host: HOST_OK });
  assert.match(stale.text, /git fetch FAILED/);
  assert.match(stale.text, /unknown, not zero/);
  assert.equal(stale.code, EXIT.INCOMPLETE);
  assert.equal(render({ trunk, prs: [], merged: [], now: NOW, fetched: true, required: [], host: HOST_OK }).code, EXIT.EXAMINED);
});

test("fetchRefs asks for every branch, not just main -- a PR head that was never fetched cannot be "
  + "counted against anything", () => {
  const calls: string[][] = [];
  assert.equal(fetchRefs((args: string[]) => { calls.push(args); return { status: 0, stdout: "" }; }), true);
  assert.deepEqual(calls, [["fetch", "--quiet", "origin", "+refs/heads/*:refs/remotes/origin/*"]]);
  assert.equal(fetchRefs(() => ({ status: 1, stdout: "" })), false,
    "a failed fetch must be reported to the caller, never silently tolerated");
});

test("#600 a PR that is behind AND red is ABSORBED, even though its owner just pushed", () => {
  const row = prRow(pr({ redChecks: ["gate"] }), 5, NOW);
  assert.equal(row.absorbed, true);
  assert.equal(row.stalled, false, "it was pushed a minute ago, so the stall predicate says nothing");
});

test("#600 behind-and-green is not absorbed -- the train will carry that one", () => {
  assert.equal(prRow(pr({ redChecks: [] }), 5, NOW).absorbed, false);
});

test("#600 red-but-current is not absorbed either -- it is just a red PR", () => {
  assert.equal(prRow(pr({ redChecks: ["gate"] }), 0, NOW).absorbed, false);
});

test("#600 section 3 names an absorbed PR as absorbed, with the reds that hold it there", () => {
  const rows = [prRow(pr({ number: 564, redChecks: ["docs", "gate"] }), 41, NOW)];
  const [line] = renderStalled(rows);
  for (const pattern of [/#564/, /ABSORBED/, /behind=41/]) assert.match(line, pattern);
  assert.match(line, /docs gate/, "naming WHICH reds, since those are what the owner has to clear");
});

test("#600 an absorbed PR is not double-reported as stalled as well", () => {
  const idle = new Date(NOW.getTime() - (STALL_MINUTES + 5) * 60000).toISOString();
  const rows = [prRow(pr({ number: 7, redChecks: ["gate"], updatedAt: idle }), 5, NOW)];
  assert.equal(renderStalled(rows).length, 1, "one PR, one line -- two lines would double the count");
  assert.match(renderStalled(rows)[0], /ABSORBED/, "and the more specific state wins");
});

test("section 4 states the WINDOW it covers, so a bare count cannot be read as a rate", () => {
  const merged = [
    { number: 2, mergedAt: "2026-09-09T07:10:29Z", checks: [{ name: "audit", conclusion: "FAILURE" }] },
    { number: 3, mergedAt: "2026-09-09T07:40:00Z", checks: [{ name: "audit", conclusion: "FAILURE" }] },
  ];
  assert.equal(windowOf(merged), "2026-09-09T07:10:29Z", "the OLDEST merge in the set bounds the window");
  const { lines } = renderMergedChecks(merged, []);
  assert.match(lines[0], /since 2026-09-09T07:10:29Z/);
});

test("a check is marked REQUIRED or NON-BLOCKING, because that is why a red one goes unread", () => {
  const merged = [{ number: 2, mergedAt: "2026-09-09T07:10:29Z",
    checks: [{ name: "audit", conclusion: "FAILURE" }, { name: "gate", conclusion: "FAILURE" }] }];
  const text = renderMergedChecks(merged, ["gate"]).lines.join("\n");
  assert.match(text, /audit .*non-blocking/);
  assert.match(text, /gate .*REQUIRED -- this one blocks/);
});

test("MUTATION TARGET: unknown required-contexts prints UNKNOWN, never 'non-blocking'", () => {
  const merged = [{ number: 2, mergedAt: "2026-09-09T07:10:29Z",
    checks: [{ name: "audit", conclusion: "FAILURE" }] }];
  const { lines, incomplete } = renderMergedChecks(merged, null);
  assert.match(lines.join("\n"), /required\? unknown/);
  assert.equal(incomplete, true, "and an unknown makes the whole table INCOMPLETE");
});

test("merged PRs whose times could not be read is INCOMPLETE; nothing merged at all is not", () => {
  const unreadable = renderMergedChecks([{ number: 2, mergedAt: null, checks: [] }], []);
  assert.match(unreadable.lines[0], /merge times unreadable/);
  assert.equal(unreadable.incomplete, true);

  const quiet = renderMergedChecks([], []);
  assert.match(quiet.lines[0], /no merged PRs in range/);
  assert.equal(quiet.incomplete, false, "nothing merged is a legitimate state, not a lookup failure");
});

import { renderHost, GIT_PROCESS_CEILING, LOAD_CEILING }
  from "../queue-table.ts";

/**
 * macOS keeps free memory small by design, so a low free figure is never a verdict. The pageout counters are since boot, so only a delta says anything.
 */
const HOST = { compressedMb: 2000, inactiveMb: 3000, freeMb: 180, pageouts: 1000,
  load: 2, gitProcesses: 3, worktrees: 12, topConsumers: null };

test("section 5 reports compressed, inactive AND free -- and never keys on free alone", () => {
  const text = renderHost(HOST).lines.join("\n");
  assert.match(text, /compressed 2000 MB/);
  assert.match(text, /inactive 3000 MB/);
  assert.match(text, /free 180 MB/);
  assert.doesNotMatch(text, /CONTENDED/,
    "free is kept small by design; a low free figure is the working state of a working machine");
});

test("MUTATION TARGET: the threshold is LOAD and the GIT COUNT, the two unambiguous numbers", () => {
  const busy = renderHost({ ...HOST, load: LOAD_CEILING + 1 }).lines.join("\n");
  assert.match(busy, /THE HOST IS CONTENDED/);
  assert.match(busy, /busy machine, NOT an idle owner/);
  assert.match(busy, /do not name people for it/);

  const manyGit = renderHost({ ...HOST, gitProcesses: GIT_PROCESS_CEILING + 1 }).lines.join("\n");
  assert.match(manyGit, /THE HOST IS CONTENDED/, "either one alone is enough");
});

test("pageouts print as a DELTA, and say so when there is no baseline", () => {
  assert.match(renderHost(HOST, null).lines.join("\n"), /no baseline yet/);
  assert.match(renderHost({ ...HOST, pageouts: 1500 }, 1000).lines.join("\n"), /\+500 since the last table/);
});

test("MUTATION TARGET: the compressor is read by LABEL, never by field position", () => {
  const stat = [
    "Mach Virtual Memory Statistics: (page size of 16384 bytes)",
    "Pages free:                                3872.",
    "Pages inactive:                          450645.",
    "Pages occupied by compressor:            790027.",
    "Pageouts:                              10614194.",
  ].join("\n");

  const positional = Number(stat.split("\n").find((line) => line.includes("compressor"))!.split(/\s+/)[2]);
  assert.ok(Number.isNaN(positional) || positional === 0,
    "the third field of that line is the word `by` -- this is the read that reported zero on a host "
    + "holding 12 GB, and the reason the parser must be labelled");

  const labelled = Number(/Pages occupied by compressor:\s+(\d+)/.exec(stat)![1]);
  assert.equal(labelled, 790027);
  assert.equal(Math.round((labelled * 16384) / 1048576), 12344,
    "790,027 pages at 16 KB is 12,344 MB -- the figure the positional read turned into 0");
});

test("the page size comes from vm_stat's own header, never a hard-coded 4096", () => {
  const stat = "Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free: 3872.";
  assert.equal(Number((/page size of (\d+)/.exec(stat) ?? [])[1]), 16384);
});

test("an unreadable host is CANNOT-ASK, never a healthy default", () => {
  const rendered = renderHost(null);
  assert.match(rendered.lines[0], /could not read/);
  assert.equal(rendered.incomplete, true);
});

test("section 5 is always present, like the other four", () => {
  const { text } = render({ trunk: { sha: "a", runId: "1", status: "completed", conclusion: "success" },
    prs: [], merged: [], now: NOW, required: [], host: HOST });
  assert.match(text, /5\. THIS HOST/);
});

test("#681 hostContention: an UNREADABLE load is never a verdict that the host is fine", () => {
  const host = { compressedMb: 1, inactiveMb: 1, freeMb: 1, pageouts: 0, load: null,
    gitProcesses: 3, worktrees: 10, topConsumers: null };
  const { contended, unknown } = hostContention(host);
  assert.equal(contended, false, "it cannot claim contention it did not measure either");
  assert.deepEqual(unknown, ["load"], "but it must SAY the load is missing, not print a bare `no`");
  const rendered = renderHost(host).lines.join("\n");
  assert.match(rendered, /COULD NOT READ: load/);
  assert.match(rendered, /not a reading of zero/);
});

test("#681 MUTATION TARGET: restoring `host.load ?? 0` makes an unreadable load pass the ceiling test silently", () => {
  const host = { compressedMb: 1, inactiveMb: 1, freeMb: 1, pageouts: 0, load: null,
    gitProcesses: null, worktrees: 10, topConsumers: null };
  const oldVerdict = (host.load ?? 0) > LOAD_CEILING || (host.gitProcesses ?? 0) > GIT_PROCESS_CEILING;
  assert.equal(oldVerdict, false, "the old expression says `not contended` on two unreadable metrics");
  const { contended, unknown } = hostContention(host);
  assert.equal(contended, false);
  assert.deepEqual(unknown, ["load", "git process count"],
    "the new one says the same `false` and NAMES what it could not ask -- the whole difference");
  assert.match(renderHost(host).lines.join("\n"), /COULD NOT READ: load, git process count/);
});

test("#681 a load genuinely above the ceiling is still reported as contended, with the reading printed", () => {
  const host = { compressedMb: 1, inactiveMb: 1, freeMb: 1, pageouts: 0, load: 15.08,
    gitProcesses: 2, worktrees: 10, topConsumers: null };
  assert.deepEqual(hostContention(host), { contended: true, unknown: [] });
  const rendered = renderHost(host).lines.join("\n");
  assert.match(rendered, /load 15\.08/, "the number is printed, not just its verdict");
  assert.match(rendered, /THE HOST IS CONTENDED/);
  assert.ok(!rendered.includes("COULD NOT READ"), "nothing was missing, so nothing is named missing");
});

test("#681 a NaN load is treated as unreadable, not as a number below the ceiling", () => {
  const host = { compressedMb: 1, inactiveMb: 1, freeMb: 1, pageouts: 0, load: NaN,
    gitProcesses: 1, worktrees: 10, topConsumers: null };
  const { contended, unknown } = hostContention(host);
  assert.equal(contended, false);
  assert.deepEqual(unknown, ["load"]);
});

test("#681 the load reads with no PATH dependency -- os.loadavg(), never a subprocess", () => {
  const [oneMinute] = loadavg();
  assert.equal(typeof oneMinute, "number");
  assert.ok(!Number.isNaN(oneMinute), "os.loadavg() cannot ENOENT the way `sysctl` on a minimal PATH did");
  assert.ok(oneMinute >= 0);
});

/**
 * #1003: THE SECOND HALF OF THAT TEST COMPARED TWO SAMPLES OF A MOVING QUANTITY, AND SO FAILED UNDER LOAD.
 *
 * It read `assert.equal(host.load, oneMinute, "hostState reports that same number, unmediated")`, where
 * `oneMinute` came from this file's own `loadavg()` and `host.load` from `hostState()`'s — two calls, two
 * instants. On a quiet host they agree; on a busy one they do not, and a parallel `npm test` is exactly
 * when the machine is busy. **Measured on one failing run: 20.875 against 19.92.** It cost three sessions a
 * diagnosis in one evening, each on a branch that does not touch this file.
 *
 * A TOLERANCE WOULD BE THE WRONG FIX. #681's subject is a MECHANISM — `hostState` must read `os.loadavg()`
 * rather than shelling out to `sysctl`, which lives in `/usr/sbin` and returned nothing for ninety minutes
 * on a host whose real load was 15.08 against a ceiling of 12, while the table printed `load ?` beside
 * "the host is fine". Equality of two live samples was a way of showing the number came from the same
 * place; it cannot show that, and a tolerance would only make the false failure rarer while proving no
 * more. So the mechanism is asserted directly: put a `sysctl` on `PATH` that SHOUTS if anything runs it,
 * and read the load anyway.
 */
const SYSCTL_MARKER = join(tmpdir(), `a11y-1003-sysctl-ran.${process.pid}`);

/** A `PATH` whose first entry holds a `sysctl` that records being run and fails. */
function pathWithShoutingSysctl(): string {
  const dir = tmpDir("a11y-1003-");
  writeFileSync(join(dir, "sysctl"), `#!/bin/sh
touch ${SYSCTL_MARKER}
echo "sysctl was run" >&2
exit 97
`);
  chmodSync(join(dir, "sysctl"), 0o755);
  return `${dir}:${process.env.PATH ?? ""}`;
}

test("#1003: hostState's load survives a PATH whose `sysctl` refuses -- the mechanism, not two samples", () => {
  const realPath = process.env.PATH;
  rmSync(SYSCTL_MARKER, { force: true });
  process.env.PATH = pathWithShoutingSysctl();
  try {
    const host = hostState();
    if (host === null) return;
    assert.equal(typeof host.load, "number");
    assert.ok(!Number.isNaN(host.load) && host.load >= 0,
      `hostState read the load as ${host.load} with a refusing sysctl on PATH -- it is shelling out again`);
  } finally {
    process.env.PATH = realPath;
  }
  assert.equal(existsSync(SYSCTL_MARKER), false,
    "hostState ran `sysctl` for the load. That is #681's own defect returning: /usr/sbin is not on the "
    + "PATH a node script inherits from a shell with a minimal one, and the failure is silent");
});

test("#1003 REPRODUCED: the assertion this replaced fails on two readings of a number that moved", () => {
  const readings = [20.875, 19.92];
  const sample = () => readings.shift() as number;
  const oneMinute = sample();
  const hostLoad = sample();
  assert.throws(() => assert.equal(hostLoad, oneMinute),
    "if these two ever compare equal the reproduction has stopped reproducing, and the row's evidence "
    + "with it");
});

test("#681 reliefFor: when NONE of the top five is ours, it says so and says throttling will not help", () => {
  const lines = reliefFor([
    { command: "com.apple.Virtualization.VirtualMachine", cpu: 134 },
    { command: "mds_stores", cpu: 61 }, { command: "WindowServer", cpu: 51 },
    { command: "zoom.us", cpu: 39 }, { command: "diagnosticd", cpu: 25 },
  ]).join("\n");
  assert.match(lines, /SOMEBODY IS USING THIS MACHINE \(zoom\.us\)/);
  assert.match(lines, /one push at a time across all/);
  assert.match(lines, /Spotlight is indexing the worktrees/);
  assert.match(lines, /NONE of the top five is ours/);
  assert.ok(!lines.includes("Ours, and stoppable now"),
    "it must not name our own processes as the cause when none of them is in the list");
});

test("#681 reliefFor: when our own suites ARE the cause, it names them with their cost", () => {
  const lines = reliefFor([{ command: "node", cpu: 127 }, { command: "tsc", cpu: 88 }]).join("\n");
  assert.match(lines, /Ours, and stoppable now: node 127%, tsc 88%/);
  assert.ok(!lines.includes("NONE of the top five is ours"));
  assert.ok(!lines.includes("SOMEBODY IS USING THIS MACHINE"),
    "no user application in the list, so no claim that a person is at the keyboard");
});

test("#681 reliefFor: an unreadable consumer list refuses to guess a remedy", () => {
  assert.deepEqual(reliefFor(null), ["     No CPU reading, so no cause -- do not guess at a remedy."]);
});

test("#681 topConsumers reads real percentages -- not the 0.0 a single top sample returns", () => {
  const consumers = topConsumers();
  if (consumers === null) return;
  assert.ok(consumers.length > 0, "something is always using the CPU");
  assert.ok(consumers.some((c) => c.cpu > 0),
    "every process reading 0.0% is the `top -l 1` signature, not a measurement");
  assert.ok(consumers.every((c) => !c.command.includes("/")),
    "the basename is what a reader recognises, not 96 characters of framework path");
  for (let i = 1; i < consumers.length; i += 1) {
    assert.ok(consumers[i - 1].cpu >= consumers[i].cpu, "sorted by cost, so the top one is the cause");
  }
});

test("#681 gitProcessCount: pgrep's exit 1 is a real ZERO, and any other failure is null", () => {
  const host = hostState();
  if (host === null) return;
  assert.ok(host.gitProcesses === null || typeof host.gitProcesses === "number");
  assert.notEqual(host.gitProcesses, null,
    "pgrep exists on this machine, so the count is a number even when it is 0");
});

import { mergeCommitsOnMain } from "../queue-table.ts";
import { blankComments } from "../lib/blank-comments.ts";

test("#737 mergeCommitsOnMain reads the FIRST-PARENT chain and names the PR each merge carries", () => {
  const log = [
    "aaaa1111\t2026-09-09T13:00:00+01:00\tMerge pull request #729 from DanBeckDev/agent/x",
    "bbbb2222\t2026-09-09T12:59:00+01:00\tMerge pull request #734 from DanBeckDev/dispatcher/y",
    "cccc3333\t2026-09-09T12:58:00+01:00\ta direct commit with no PR",
  ].join("\n");
  const rows = mergeCommitsOnMain(3, { run: () => log });
  assert.ok(rows, "a readable log yields rows");
  assert.deepEqual(rows.map((r) => r.pr), [729, 734, null],
    "a commit that names no PR is null, never guessed -- a direct push to main is a real thing");
  assert.deepEqual(rows.map((r) => r.sha), ["aaaa1111", "bbbb2222", "cccc3333"]);
});

test("#737 THE REGRESSION: a check on the MERGE COMMIT is counted -- the old population could not reach it", () => {
  const merged = [
    { number: 729, sha: "bdf9c0ba", checks: [{ name: "audit", conclusion: "FAILURE" }] },
    { number: 734, sha: "8786c9eb", checks: [{ name: "audit", conclusion: "FAILURE" }] },
    { number: 723, sha: "861ffbb7", checks: [{ name: "gate", conclusion: "SUCCESS" }] },
  ];
  const { byName } = nonSuccessByName(merged);
  assert.deepEqual(byName.get("audit"), [729, 734],
    "the section must report a check that is red on main, whatever event produced it");
});

test("#737 a commit whose checks could not be READ is unreadable, never a clean commit", () => {
  const { byName, unreadable } = nonSuccessByName([
    { number: 1, sha: "aaaa", checks: null },
    { number: 2, sha: "bbbb", checks: [{ name: "gate", conclusion: "SUCCESS" }] },
  ]);
  assert.deepEqual(unreadable, [1], "a failed lookup is CANNOT-ASK, and folding it into clean is the "
    + "defect this file has now hit five times in other guards");
  assert.equal(byName.size, 0);
});

test("#737 a direct commit to main with a red check still counts, with no PR number to name", () => {
  const { byName } = nonSuccessByName([
    { number: null, sha: "dddd4444", checks: [{ name: "audit", conclusion: "FAILURE" }] },
  ]);
  assert.deepEqual(byName.get("audit"), [null],
    "red on main is red on main; a check that arrived without a PR is exactly the kind this section "
    + "exists to surface, and dropping it would rebuild the blind spot one level down");
});


test("#761 section 5 never recommends the marker, which was measured not to work", () => {
  const consumers = [{ command: "mds_stores", cpu: 80 }, { command: "WindowServer", cpu: 30 }];
  const relief = reliefFor(consumers).join("\n");
  assert.match(relief, /Spotlight is indexing the worktrees/, "the cause is still named");
  assert.match(relief, /does NOT help/, "and the marker is named as not helping");
  assert.ok(!/stops it being indexed at all/.test(relief),
    "the withdrawn claim must not survive anywhere a reader reaches");
});

test("#761 a user application makes the state say THROTTLED, not merely describe it", () => {
  const relief = reliefFor([{ command: "zoom.us", cpu: 49 }, { command: "mds_stores", cpu: 61 }]).join("\n");
  assert.match(relief, /THROTTLED/,
    "a reader must be able to SEE the state rather than infer it from a paragraph");
  assert.match(relief, /zoom\.us/, "and which application, so they can tell when it is gone");
  assert.match(relief, /carries serialise/);
});

test("#761 no user application means no THROTTLED line -- the word must stay meaningful", () => {
  const relief = reliefFor([{ command: "node", cpu: 120 }, { command: "tsc", cpu: 40 }]).join("\n");
  assert.ok(!/THROTTLED/.test(relief),
    "printing it on every contended host is how a state word stops being read");
});

test("#784 CANCELLED is not red -- a superseded run is not a verdict about the commit", () => {
  const { byName } = nonSuccessByName([
    { number: 1, sha: "a", checks: [{ name: "audit", conclusion: "CANCELLED" }] },
    { number: 2, sha: "b", checks: [{ name: "audit", conclusion: "FAILURE" }] },
    { number: 3, sha: "c", checks: [{ name: "check", conclusion: "cancelled" }] },
  ]);
  assert.deepEqual(byName.get("audit"), [2], "only the real failure counts");
  assert.equal(byName.get("check"), undefined, "a name that was only ever cancelled is not reported red");
});

test("#784 an EMPTY conclusion is in flight, not red -- and that was already true, now deliberately", () => {
  const { byName } = nonSuccessByName([
    { number: 1, sha: "a", checks: [{ name: "gate", conclusion: "" }] },
  ]);
  assert.equal(byName.size, 0);
});

test("#784 the SAME list serves section 2 and section 4 -- it existed twice and was about to drift", () => {
  for (const conclusion of ["SUCCESS", "SKIPPED", "NEUTRAL", "CANCELLED", ""]) {
    assert.equal(isRed({ conclusion }), false, `${conclusion || "(empty)"} must not read as red anywhere`);
  }
  assert.equal(isRed({ conclusion: "FAILURE" }), true);
  assert.equal(isRed({ conclusion: "TIMED_OUT" }), true, "a timeout IS a verdict about the commit");
});

test("#784 MUTATION TARGET: restoring the list without CANCELLED reproduces the over-count exactly", () => {
  const pre = ["SUCCESS", "SKIPPED", "NEUTRAL", ""];
  const wouldCount = ["CANCELLED", "cancelled"]
    .filter((c) => !pre.includes(c.toUpperCase()));
  assert.deepEqual(wouldCount, ["CANCELLED", "cancelled"],
    "the pre-fix list reports a superseded run as red, which is the six-of-ten that was quoted");
});

test("#790 renderBudget names an EXHAUSTED pool as exhausted, not as a small number", () => {
  const out = renderBudget({
    core: { remaining: 2887, limit: 5000, used: 2113, resetInMinutes: 16 },
    graphql: { remaining: 0, limit: 5000, used: 5000, resetInMinutes: 15 },
  }, 11);
  assert.match(out, /graphql 5000 used, 0 remaining of 5000/);
  assert.match(out, /GRAPHQL IS EXHAUSTED/,
    "0 of 5000 in a row of numbers reads as a number; it needs its own line");
  assert.match(out, /gh pr list.*fail/, "and it must say what stops working, not only that a pool is empty");
  assert.match(out, /SHARED across every session/);
  assert.ok(!/CORE IS EXHAUSTED/.test(out), "the healthy pool must not be reported as exhausted");
});

test("#790 a pool that could not be READ is UNREADABLE, never zero", () => {
  const out = renderBudget({ core: null, graphql: { remaining: 400, limit: 5000, used: 4600, resetInMinutes: 9 } }, 3);
  assert.match(out, /core UNREADABLE/,
    "'I could not ask' and 'nothing is left' are the two states this line exists to keep apart");
  assert.ok(!/CORE IS EXHAUSTED/.test(out));
});

test("#790 under 10% warns without claiming exhaustion", () => {
  const out = renderBudget({
    core: { remaining: 400, limit: 5000, used: 4600, resetInMinutes: 9 },
    graphql: { remaining: 5000, limit: 5000, used: 0, resetInMinutes: 59 },
  }, 7);
  assert.match(out, /core under 10%/);
  assert.ok(!/EXHAUSTED/.test(out), "400 left is not none left");
});

test("#790 both pools unreadable says so once, and still reports what the table spent", () => {
  assert.match(renderBudget(null, 14), /could not read either pool.*spent 14/);
});

test("the budget line NAMES each quantity -- `used` and `remaining` beside their numbers, never a bare fraction", () => {
  const pool = { remaining: 4961, limit: 5000, used: 39, resetInMinutes: 54 };
  const out = renderBudget({ core: pool, graphql: pool }, 19);
  assert.match(out, /core 39 used, 4961 remaining of 5000/);
  assert.doesNotMatch(out, /core 4961\/5000/,
    "the fraction that was misread must not be reconstructible from this line");
  assert.match(out, /resets in 54m/,
    "and the reset says `resets in`, or `(54m)` reads as 54 minutes of budget left");
});

test("MUTATION: the words are not decoration -- swapping used and remaining changes what the line says", () => {
  const out = renderBudget(
    { core: { remaining: 39, limit: 5000, used: 4961, resetInMinutes: 3 }, graphql: null }, 19);
  assert.match(out, /core 4961 used, 39 remaining of 5000/);
  assert.match(out, /under 10%/, "and 39 of 5000 remaining must still raise its own line");
});

test("#1405 apiBudget is what the code host reads of the two pools, and null when it reads neither -- never a zero", () => {
  const world = tableWorld();
  const reading = {
    core: { remaining: 4000, limit: 5000, used: 1000, resetInMinutes: null, resource: null, resetAt: null },
    graphql: { remaining: 0, limit: 5000, used: 5000, resetInMinutes: null, resource: null, resetAt: null },
  };
  world.tail.queue.budget = reading;
  assert.deepEqual(apiBudget({ run: NO_RUN }), reading, "0 remaining is an answer: the outage this line exists to report");
  world.tail.queue.budget = { ...reading, graphql: null };
  assert.equal(apiBudget({ run: NO_RUN })?.graphql, null, "a pool that could not be read is UNREADABLE");
  assert.equal(apiBudget({ run: NO_RUN })?.core?.remaining, 4000, "the positive control: the readable pool beside it is still read");
  world.tail.queue.budget = null;
  assert.equal(apiBudget({ run: NO_RUN }), null);
});

test("#1405 apiBudget with no run is REFUSED by name -- a defaulted run is two live gh calls", () => {
  assert.throws(() => apiBudget(), /apiBudget: no run given/);
  assert.throws(() => apiBudget({}), /apiBudget: no run given/);
});

test("#1405 render() draws the budget it is HANDED, and says it could not read one when handed none", () => {
  const base = { trunk: { sha: "a", runId: "1", status: "completed", conclusion: "success" },
    prs: [], merged: [], now: NOW, required: [], host: HOST_OK };
  const pool = { remaining: 4961, limit: 5000, used: 39, resetInMinutes: 54 };
  assert.match(render({ ...base, budget: { core: pool, graphql: pool }, spent: 7 }).text,
    /core 39 used, 4961 remaining of 5000.*this table spent 7/);
  assert.match(render(base).text, /api budget: could not read either pool \(this table spent 0 call/);
});

test("#1405 wiring: collect() reads the budget LAST through the live runner, and render() reads none", () => {
  const source = readFileSync(new URL("../queue-table.ts", import.meta.url), "utf8");
  const body = (name: string) => {
    const start = source.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `function ${name} is in the script`);
    return blankComments(source.slice(start, source.indexOf("\n}\n", start)));
  };
  assert.match(body("collect"), /return \{ \.\.\.data, budget: apiBudget\(\{ run: ghHeaders \}\), spent: ghCallsMade\(\) \};/);
  assert.doesNotMatch(`${body("render")}${body("withBudget")}`, /apiBudget\(|ghCallsMade\(|ghHeaders|execFileSync/,
    "drawing a table reads no budget");
  assert.equal(typeof ghHeaders, "function");
});

test("branchPrefixCensus: every branch carries a prefix -- none named", () => {
  const census = branchPrefixCensus(["agent/foo-1", "lead/bar-2", "dispatcher/baz-3", "main"]);
  assert.equal(census.total, 4);
  assert.deepEqual(census.noPrefix, []);
});

test("#790 ACCEPTANCE, MUTATION TARGET: a branch with no prefix at all is NAMED, exactly #790's own "
  + "measured anomaly (a branch literally called `origin`)", () => {
  const census = branchPrefixCensus(["agent/foo-1", "origin", "main"]);
  assert.deepEqual(census.noPrefix, ["origin"]);
});

test("branchPrefixCensus: `main` is the one accepted no-prefix name, never reported as a stray", () => {
  const census = branchPrefixCensus(["main"]);
  assert.deepEqual(census.noPrefix, []);
});

test("fetchRemoteBranchesChecked: local mirror count matches the remote's own count -- returns both", () => {
  const run = (args: string[]) => (args[0] === "for-each-ref"
    ? "origin/agent/foo-1\t\norigin/main\t\n"
    : "abc\trefs/heads/agent/foo-1\ndef\trefs/heads/main\n");
  const result = fetchRemoteBranchesChecked({ run });
  assert.deepEqual(result.branches, ["agent/foo-1", "main"]);
  assert.equal(result.remoteCount, 2);
});

test("#790 CORRECTION (tracker-auditor, 2026-09-09): `origin/HEAD` is a SYMBOLIC REF, not a branch -- "
  + "its own short name collapses to the bare string `origin`, which reads exactly like the anomaly this "
  + "census exists to catch. Excluded by `%(symref)` being non-empty, never by name, and does not count "
  + "against the remote's own head total either", () => {
  const run = (args: string[]) => (args[0] === "for-each-ref"
    ? "origin/agent/foo-1\t\norigin/main\t\norigin\trefs/remotes/origin/main\n"
    : "abc\trefs/heads/agent/foo-1\ndef\trefs/heads/main\n");
  const result = fetchRemoteBranchesChecked({ run });
  assert.deepEqual(result.branches, ["agent/foo-1", "main"], "origin/HEAD must not appear as a branch");
  assert.equal(result.remoteCount, 2, "and it must not inflate the count the remote is compared against");
  const census = branchPrefixCensus(result.branches);
  assert.deepEqual(census.noPrefix, [], "so it is never named as a prefix-less stray");
});

test("#790 ACCEPTANCE, MUTATION TARGET: the local mirror reading FEWER branches than the remote reports "
  + "REFUSES -- the exact shape a stale `fetch` would produce", () => {
  const run = (args: string[]) => (args[0] === "for-each-ref"
    ? "origin/main\n"
    : "abc\trefs/heads/agent/foo-1\ndef\trefs/heads/main\n");
  assert.throws(() => fetchRemoteBranchesChecked({ run }),
    /examined 1 branch\(es\) from the local mirror but the remote reports 2/);
});

test("fetchRemoteBranchesChecked throws, never returns an empty census, when git fails", () => {
  const run = () => { throw new Error("git: not a repository"); };
  assert.throws(() => fetchRemoteBranchesChecked({ run }), /could not list remote-tracking branches/);
});

test("renderBranchPrefixes: OK line states examined against the remote's own count", () => {
  const out = renderBranchPrefixes({ branches: ["agent/foo-1", "main"], remoteCount: 2 });
  assert.match(out.lines[0], /OK\s+2 of 2 remote branch\(es\) checked/);
  assert.equal(out.incomplete, false);
});

test("renderBranchPrefixes: a no-prefix stray is named, not folded into the OK line", () => {
  const out = renderBranchPrefixes({ branches: ["agent/foo-1", "origin", "main"], remoteCount: 3 });
  assert.match(out.lines[0], /NO PREFIX\s+origin/);
});

test("renderBranchPrefixes: a failed census is shown, not treated as INCOMPLETE -- no owner to page over "
  + "a branch read the way a stale trunk fetch would be", () => {
  const out = renderBranchPrefixes(null);
  assert.match(out.lines[0], /could not census remote branches/);
  assert.equal(out.incomplete, false);
});

test("section 6 (branch prefixes) is always printed, and a missing census does not fail the table's exit "
  + "code", () => {
  const { text, code } = render({ trunk: { sha: "a", runId: "1", status: "completed", conclusion: "success" },
    prs: [], merged: [], now: NOW, required: [], host: HOST_OK });
  assert.match(text, /6\. BRANCH PREFIXES/);
  assert.match(text, /could not census remote branches/);
  assert.equal(code, EXIT.EXAMINED);
});

test("section 6 reports a real branch census when collect() supplies one", () => {
  const { text } = render({ trunk: { sha: "a", runId: "1", status: "completed", conclusion: "success" },
    prs: [], merged: [], now: NOW, required: [], host: HOST_OK,
    branchCensus: { branches: ["agent/foo-1", "origin", "main"], remoteCount: 3 } });
  assert.match(text, /NO PREFIX\s+origin/);
});

test("requiredContexts is the list the code host reads, and null (printed as unknown) when it reads none -- not a default", () => {
  const world = tableWorld();
  world.gate.requiredChecks = ["gate"];
  assert.deepEqual(requiredContexts(), ["gate"]);
  world.gate.requiredChecks = null;
  assert.equal(requiredContexts(), null);
  world.gate.requiredChecks = [];
  assert.equal(requiredContexts(), null, "the classic `contexts: []` must not read as 'nothing is required'");
});

/**
 * REST has no merge-queue field: a pull request at the front of the queue reads auto_merge null, so its queue state comes from GraphQL.
 * @param over the fields that differ from the default pull request
 */
const restPr = (over = {}) => ({ number: 2239, head: { ref: "agent/x-2239", sha: "b".repeat(40) },
  updated_at: "2026-09-23T21:03:00Z", auto_merge: null, draft: false, labels: [], ...over });
/** The observed shape (#2239 at 2026-09-23T21:03:26Z): REST `auto_merge: null`, GraphQL says position 1. */
const queuedNode = { number: 2239, autoMergeRequest: null,
  mergeQueueEntry: { state: "AWAITING_CHECKS", position: 1 } };
const plainNode = (number: number, over = {}) => ({ number, autoMergeRequest: null, mergeQueueEntry: null, ...over });
const armedLine = (rows: unknown[]) => renderOpenPRs(rows.map((r) => prRow(r as never, 0, NOW))).lines[0];

test("#2245 a pull request at the FRONT of the queue is QUEUED, never UNARMED", () => {
  const state = armedState(restPr(), new Map([[2239, queuedNode]]));
  assert.equal(state.armed, true, "REST auto_merge is null and the queue entry alone makes it armed");
  const line = armedLine([pr({ number: 2239, ...state })]);
  assert.match(line, /QUEUED\(1\)/);
  assert.doesNotMatch(line, /UNARMED/);
});

test("#2245 CONTROL: in neither state, with the queue READ, is UNARMED -- the word still means something", () => {
  const state = armedState(restPr({ number: 7 }), new Map([[7, plainNode(7)]]));
  assert.deepEqual(state, { armed: false, queue: null });
  assert.match(armedLine([pr({ number: 7, ...state })]), /UNARMED/);
});

test("#2245 a pending auto-merge is still `armed`, and is not called QUEUED", () => {
  const state = armedState(restPr({ number: 8, auto_merge: { merge_method: "merge" } }), new Map([[8, plainNode(8)]]));
  assert.equal(state.armed, true);
  const line = armedLine([pr({ number: 8, ...state })]);
  assert.match(line, /armed /);
  assert.doesNotMatch(line, /QUEUED|UNARMED/);
});

test("#2245 an UNREADABLE queue is `armed?` and INCOMPLETE, never UNARMED -- the defect must not return by outage", () => {
  const state = armedState(restPr(), null);
  assert.equal(state.armed, null);
  const { lines, incomplete } = renderOpenPRs([prRow(pr({ ...state }), 0, NOW)]);
  assert.match(lines[0], /armed\?/);
  assert.doesNotMatch(lines[0], /UNARMED/);
  assert.equal(incomplete, true);
  assert.equal(armedState(restPr({ auto_merge: { merge_method: "merge" } }), null).armed, true,
    "a REST auto_merge that is set is armed whatever the queue read said");
  assert.equal(armedState(restPr({ number: 9 }), new Map([[7, plainNode(7)]])).armed, null,
    "a PR absent from the queue answer is unread, not unqueued");
});

test("#2245 a queued PR held by a person is the FAILURE state HELD+ARMED, not plain HELD", () => {
  const state = armedState(restPr(), new Map([[2239, queuedNode]]));
  assert.match(armedLine([pr({ number: 2239, holders: ["ceo"], ...state })]), /HELD\+ARMED\(ceo\)/);
});

/**
 * The observed shape: the pull request's auto-merge is off, and the queue says position 1.
 * @param pull the open pull request the queue entry is for
 */
const queuedAtFront = (pull: FakeRowPull) => ({ state: "AWAITING_CHECKS", enqueuedAt: "2026-09-23T21:03:26Z", position: 1, headSha: pull.headRefOid ?? null, pull: pull.number, pullId: `PR_${pull.number}` });

test("#2245 openPRs asks the QUEUE as well as the REST list, and reads a queued PR as armed", () => {
  const world = tableWorld();
  world.queue.entries = [queuedAtFront(openPull(world))];
  const rows = openPRs()!;
  assert.equal(world.calls.filter((call) => call === "pullQueueStatesOf").length, 1,
    "ONE bulk queue call for the whole list -- not a call per pull request");
  assert.ok(world.calls.includes("openPullRowsOf"), "the REST list");
  assert.equal(rows[0].armed, true);
  assert.deepEqual(rows[0].queue, { state: "AWAITING_CHECKS", position: 1 });
});

test("#2245 a FAILING queue call leaves openPRs answering from REST, with armed unknown for the unarmed", () => {
  const world = tableWorld();
  openPull(world);
  openPull(world, { number: 3, headRefName: "agent/y-3", headRefOid: "c".repeat(40), armed: true });
  world.failures.set("pullQueueStatesOf", new Error("GraphQL pool exhausted"));
  const rows = openPRs()!;
  assert.deepEqual(rows.map((r: { armed: boolean | null }) => r.armed), [null, true]);
  assert.equal(queueEntries(), null, "an unreadable queue is null, never an empty map");
});

test("#2245 a failing REST list is still `null` -- the queue call does not paper over it", () => {
  const world = tableWorld();
  world.queue.entries = [queuedAtFront(openPull(world))];
  world.failures.set("openPullRowsOf", new Error("REST down"));
  assert.equal(openPRs(), null);
});

/**
 * The check runs of a head the code host reads: REST check runs, `conclusion` LOWER-CASE.
 * @param runs each check run, as its name and its conclusion
 */
const checkRuns = (...runs: [string, string][]) =>
  runs.map(([name, conclusion], id) => ({ id, name, status: "completed", conclusion, completedAt: "2026-10-02T08:00:00Z" }));
/** `openPRs` over one PR carrying `labels` whose head has `runs`, returning its row at `behind` commits behind. */
function tableRow(labels: string[], runs: [string, string][], behind = 5) {
  const world = tableWorld();
  openPull(world, { labels, checkRuns: checkRuns(...runs) });
  return prRow(openPRs()![0], behind, NOW);
}

/**
 * THE FAKE CODE HOST, INSTALLED (A11-160, step 9): the table reads GitHub through the code host's named operations, so a test seeds the world (open pull requests, the merge queue, a head's check runs, the
 * budget) and installs it. The argument lists those reads send, and the way the plugin reads GitHub's answers, are `plugins/github/rows/queue-rows.test.ts`'s.
 */
function tableWorld() {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  return host.rowsWorld;
}
/**
 * An open pull request in the world, as the listing carries it: on `agent/x-2239`, not armed, with nothing running.
 * @param world the fake code host's world, which the pull request is put in
 * @param over the fields that differ from the default pull request
 */
function openPull(world: ReturnType<typeof tableWorld>, over: Partial<FakeRowPull> = {}): FakeRowPull {
  const pull: FakeRowPull = { number: 2239, body: "", headRefName: "agent/x-2239", labels: [], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: "2026-09-23T21:03:00Z", updatedAt: "2026-09-23T21:03:00Z",
    comments: [], headRefOid: "b".repeat(40), ...over };
  world.pulls.set(pull.number, pull);
  return pull;
}
const HOLD_ONLY: [string, string][] = [["deliberateRefusals", "failure"], ["gate", "failure"], ["check", "success"]];

test("#2981 a HELD PR whose only red is the hold's own two jobs carries no `red` and is NOT absorbed", () => {
  const row = tableRow(["hold:ceo"], HOLD_ONLY);
  assert.deepEqual(row.holders, ["hold:ceo"], "the hold is read off the same listing as the rest of the row");
  assert.deepEqual(row.red, [], "deliberateRefusals and gate fail BY DESIGN on a hold (#2883, #2954)");
  assert.equal(row.absorbed, false, "behind and held is a decision somebody made, not a red its owner is fixing");
});

test("#2981 a HELD PR with a REAL red is still absorbed, and the table names the real one", () => {
  const row = tableRow(["hold:ceo"], [...HOLD_ONLY, ["docs", "failure"]]);
  assert.deepEqual(row.red, ["docs"], "the hold's own jobs are left out, the real failure is not");
  assert.equal(row.absorbed, true);
});

test("#2981 POSITIVE CONTROL: the same two jobs on an UNHELD PR are a breakage, and absorbed when behind", () => {
  const row = tableRow([], HOLD_ONLY);
  assert.deepEqual([...row.red!].sort(), ["deliberateRefusals", "gate"]);
  assert.equal(row.absorbed, true);
});

test("#2981 an unreadable check list stays `null` through the adapter, never an empty list of reds", () => {
  const world = tableWorld();
  const pull = openPull(world, { labels: ["hold:ceo"] });
  world.tail.queue.checks.set(pull.headRefOid!, new Error("check-runs refused"));
  assert.equal(openPRs()![0].redChecks, null);
});

test("#2981 a running, skipped or cancelled check is not red for the table either", () => {
  const row = tableRow([], [["a", "cancelled"], ["b", "skipped"], ["c", "neutral"], ["d", "success"]]);
  assert.deepEqual(row.red, []);
});

/** The three spellings of the auto-merge and queue fields may appear in code only inside `armedState` and the GraphQL query constant. */
const AUTO_MERGE_FIELDS = /auto_merge|autoMergeRequest|mergeQueueEntry/;

/** The code of `source` with comments, `armedState`'s body and `QUEUE_QUERY`'s string removed, and the return type of `queueEntries` too, since a type annotation names the fields without reading them. */
function codeOutsideArmedState(source: string): string {
  const uncommented = blankComments(source);
  const start = uncommented.indexOf("export function armedState(");
  assert.ok(start >= 0, "armedState is in the script");
  const end = uncommented.indexOf("\n}\n", start);
  assert.ok(end > start, "armedState's body ends");
  return (uncommented.slice(0, start) + uncommented.slice(end))
    .replace(/export const QUEUE_QUERY =[\s\S]*?;\n/, "")
    .replace(/(export function queueEntries\([^\n]*\)): Map<[^\n]*> \| null \{/, "$1 {");
}

const queueTableSource = () => readFileSync(new URL("../queue-table.ts", import.meta.url), "utf8");

test("#2245 no second derivation of `armed`, however spelled: the fields are read only inside armedState", () => {
  const outside = codeOutsideArmedState(queueTableSource());
  assert.doesNotMatch(outside, AUTO_MERGE_FIELDS, "a REST/GraphQL arming field is read outside armedState");
  const inside = queueTableSource().split("export function armedState(")[1].split("\n}\n")[0];
  assert.match(inside, /const armed = armedFromApi\(view\);/, "armedState asks the shared predicate");
});

test("#2245 CONTROL for the source guard: a renamed raw derivation IS caught, and the shipped file is NOT", () => {
  const renamed = queueTableSource().replace("armed: pr.armed,", "armed: Boolean(pr.auto_merge),");
  assert.notEqual(renamed, queueTableSource(), "the mutation applied");
  assert.match(codeOutsideArmedState(renamed), AUTO_MERGE_FIELDS);
  assert.doesNotMatch(codeOutsideArmedState(queueTableSource()), AUTO_MERGE_FIELDS);
});
