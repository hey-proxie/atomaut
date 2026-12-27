/**
 * #3533: THE ORG KNOWS WHICH `agent-org` EVERY RUNNER RUNS, AND WHETHER IT IS THE NEWEST. The measured failure: the host ran `v0.22.0` while a11ign's repository still resolved `0.7.8`, and a
 * detector that compares only the tool checkout printed agreement. So the cases below are the ones a checkout-only reading gets wrong, and the emptiness in (1) and (3) is read against (2), which
 * differs from (3) only in the newest tag's AGE.
 *
 * Numbers refer to the row's Acceptance list.
 * `org-health.ts` resolves the project it serves at import, so the host file is set before the tool is imported (the `../../org-health` imports below), and `host-units.ts` runs in a child because it calls `git log --all`, which would add a history requirement to importing it.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, cpSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { TestBody } from "../../lib/stand-ins/environment-fixture.types.ts";
import type { Restore } from "../suite-slots/suite-slot-hold.types.ts";
import type { NotFound } from "../../lib/test-runs/runner-comparison.types.ts";
import type { AgreementOverrides, CiRunVersion, NullableCiRunVersion, PinnedCiRun, ResolvedWorktree, UnreadableCiRun, UnreadableCopy, WorktreeReadOptions } from "./tool-version-agreement.types.ts";
import { isUnreadable } from "../../lib/unreadable.ts";

const SCRATCH = mkdtempSync(join(tmpdir(), "tool-version-agreement-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/org-health/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;

const library = await import("../../lib/versions/tool-version-agreement-program.ts");
const { NOT_FOUND } = await import("../../lib/test-runs/runner-comparison.ts");
const { readToolAgreement } = await import("../../org-health/board-truth-and-access-readings.ts");
const { agreement, agreementReport, releaseCycleMs, shippedReleaseCycleMs, readWorktree, readLastCiRun, memoFile, mainDeclaresAgentOrg, RESOLVER_LINE, lockedCommit } = library;

const MINUTE = 60_000;
const NOW = Date.parse("2026-10-04T20:00:00Z");
/**
 * Written out as 13 minutes, never as `shippedReleaseCycleMs()`: the derivation is pinned on its own below, and a test that reads the constant it checks passes whatever it is.
 * It must exceed the update path's own latency: the median gap between releases is not the cycle, or one of them would fire on every tick.
 */
const CYCLE = 13 * MINUTE;
const TAGS = ["v0.9.0", "v0.21.3", "v0.22.0"];
const NEWEST_OLD = NOW - 30 * MINUTE;
const NEWEST_FRESH = NOW - 5 * MINUTE;
const localTagAndDateGit = (arguments_: string[]) => (arguments_[0] === "ls-remote" ? "sha\trefs/tags/v0.22.0\n" : "1759608926\n");

/** A runner factory that records each request into `asked` and each argument list into `answers`, and answers every call with "out". */
function recordingRunnerWith(asked: unknown[], answers: string[][]) {
  const answerAndRecord = (arguments_: string[]) => {
    answers.push([...arguments_]);
    return "out";
  };
  return (request: unknown) => {
    asked.push(request);
    return answerAndRecord;
  };
}

type Fact = Parameters<typeof agreement>[0]["runners"][number];
const tool = (version: string | NotFound, extra: object = {}): Fact => ({ kind: "tool", runner: "tool checkout /host/atomaut", version, ...extra });
/**
 * While the project's `main` still declares the dependency, a worktree with nothing resolved is no signal; once it does not, a resolved copy is a signal whatever its version.
 * @param path the worktree's directory
 * @param resolved the version its copy resolves to, or `NOT_FOUND` when none is linked
 * @param options the worktree's reading options
 * @param options.declared whether the project's `main` still declares the dependency
 */
const worktree = (path: string, resolved: string | NotFound, { declared = true }: WorktreeReadOptions = {}): Fact => ({ kind: "worktree", runner: path, resolved, declared });
const ci = (version: string | NotFound): Fact => ({ kind: "ci", runner: "last completed ci.yml run on main (#1)", version });
/**
 * A newest tag whose age could not be read (`newestCutAt: null`) makes a difference unknown: never a signal on a guess, never agreement.
 * @param runners the facts read from each runner
 * @param over the tags and the newest tag's cut time, replacing the defaults
 * @param over.tags the release tags the checkout lists
 * @param over.tagsUnread true when the checkout's tags could not be read
 * @param over.newestCutAt when the newest tag was cut, in milliseconds
 * @param over.ageUnknown true when the newest tag's age could not be read
 */
const read = (runners: Fact[], over: AgreementOverrides = {}) => {
  const { ageUnknown = false, tagsUnread = false, ...rest } = over;
  return agreement({ now: NOW, tags: TAGS, newestCutAt: NEWEST_OLD, runners, cycleMs: CYCLE, ...rest, ...(tagsUnread ? { tags: null } : {}), ...(ageUnknown ? { newestCutAt: null } : {}) });
};

function withCodeHost(host: CodeHost, check: TestBody): void {
  const restore = installCodeHost(host);
  try {
    check();
  } finally {
    restore();
  }
}

function installCodeHost(host: CodeHost): Restore {
  substituteCodeHost(host);
  return forgetActivation;
}

function assertUnreadableTags(given: AgreementOverrides): void {
  const unreadable = read([tool("v0.22.0"), ci("v0.22.0")], given);
  assert.notEqual(unreadable.unreadable, null, `tags ${JSON.stringify(given)}`);
  assert.deepEqual(unreadable.readings.map((r) => r.verdict), ["unread", "unread"], "no newest tag to compare to is not agreement");
  assert.match(agreementReport(unreadable, NOW), /UNREADABLE/);
}

test("THE CYCLE IS DERIVED FROM THE TIMER UNIT, never typed in: the interval, the tag lag, one more tick", () => {
  assert.equal(releaseCycleMs("[Timer]\nOnBootSec=2min\nOnUnitActiveSec=2min\n"), CYCLE, "2 + 9 + 2 minutes");
  assert.equal(releaseCycleMs("[Timer]\nOnUnitActiveSec=5min\n"), 19 * MINUTE, "a different timer gives a different cycle, so it IS read from the unit");
  assert.equal(releaseCycleMs("[Timer]\nOnUnitActiveSec=90s\n"), (90 + 9 * 60 + 90) * 1000);
  assert.throws(() => releaseCycleMs("[Timer]\nOnBootSec=2min\n"), /OnUnitActiveSec/, "a unit with no interval refuses rather than guessing a cycle");
  assert.equal(shippedReleaseCycleMs(), CYCLE, "the shipped `host/work-tick.timer.in` is the 2-minute tick");
  assert.ok(CYCLE > 9 * MINUTE + 2 * MINUTE, "longer than the tag lag plus a tick");
});

test("(1) all three readings at the newest tag give no signal -- read against (2), which differs only in the tag's age", () => {
  const result = read([tool("v0.22.0"), worktree("/w/a", "0.22.0"), ci("v0.22.0")]);
  assert.equal(result.newest, "v0.22.0");
  assert.deepEqual(result.signals, []);
  assert.deepEqual(result.readings.map((r) => r.verdict), ["current", "current", "current"]);
});

test("(2) the tool checkout at v0.21.3 with v0.22.0 cut more than one cycle ago names the runner, the version it runs and the newest tag", () => {
  const result = read([tool("v0.21.3"), ci("v0.22.0")]);
  assert.equal(result.signals.length, 1, "POSITIVE CONTROL: the case (1) and (3) are read against");
  const [signal] = result.signals;
  assert.equal(signal.runner, "tool checkout /host/atomaut");
  assert.equal(signal.version, "v0.21.3");
  assert.equal(signal.newest, "v0.22.0");
  assert.match(signal.detail, /v0\.21\.3/);
  assert.match(signal.detail, /v0\.22\.0/);
});

test("(3) the same state with v0.22.0 cut less than one cycle ago gives none -- and the bound is strict: exactly one cycle is still none", () => {
  assert.deepEqual(read([tool("v0.21.3")], { newestCutAt: NEWEST_FRESH }).signals, []);
  assert.deepEqual(read([tool("v0.21.3")], { newestCutAt: NOW - CYCLE }).signals, [], "exactly one cycle old is not OVER one");
  assert.equal(read([tool("v0.21.3")], { newestCutAt: NOW - CYCLE - 1000 }).signals.length, 1, "a second over is");
  const young = read([tool("v0.21.3")], { newestCutAt: NEWEST_FRESH });
  assert.equal(young.readings[0].verdict, "current", "waiting for its next tick is not a disagreement");
});

test("(4) a worktree resolving 0.7.8 names that worktree's path; none gives no signal before the removal row, and after it only a resolved copy does", () => {
  const behind = read([worktree("/home/agent/repos/wt-1127", "0.7.8")]);
  assert.equal(behind.signals.length, 1);
  assert.equal(behind.signals[0].runner, "/home/agent/repos/wt-1127");
  assert.equal(behind.signals[0].version, "0.7.8");
  assert.equal(behind.signals[0].kind, "worktree");

  assert.deepEqual(read([worktree("/w/none", NOT_FOUND, { declared: true })]).signals, []);
  assert.deepEqual(read([worktree("/w/none", NOT_FOUND, { declared: false })]).signals, []);
  const returned = read([worktree("/w/back", "0.22.0", { declared: false })], { newestCutAt: NEWEST_FRESH });
  assert.equal(returned.signals.length, 1, "a resolved copy where none is expected is the signal, whatever its version");
  assert.equal(returned.readings[0].verdict, "returned");
  assert.equal(returned.signals[0].runner, "/w/back");
});

test("(4) POSITIVE CONTROL: the host at 0.22.0 with a worktree at 0.7.8 -- a detector that reads only the tool checkout prints agreement; this one does not", () => {
  const checkoutOnly = read([tool("v0.22.0")]);
  assert.deepEqual(checkoutOnly.signals, [], "the measured failure: the checkout-only reading agrees");
  const withWorktree = read([tool("v0.22.0"), worktree("/home/agent/repos/a11y-witness", "0.7.8")]);
  assert.deepEqual(withWorktree.signals.map((s) => s.runner), ["/home/agent/repos/a11y-witness"]);
});

test("(5) a CI run that names no version is UNKNOWN, a tag list with no stable tag is UNREADABLE, an unreadable runner is NAMED -- none of them agreement", () => {
  const unnamed = read([ci(NOT_FOUND)]);
  assert.equal(unnamed.readings[0].verdict, "unknown");
  assert.match(unnamed.readings[0].detail, /UNKNOWN/);
  assert.deepEqual(unnamed.signals, []);

  for (const given of [{ tags: ["v0.22.0-rc.1", "latest", "0.22.0"] }, { tags: [] }, { tagsUnread: true }]) assertUnreadableTags(given);

  const unread = read([{ kind: "worktree", runner: "/w/denied", unreadable: "EACCES: permission denied" }, tool("v0.22.0")]);
  assert.equal(unread.readings[0].verdict, "unread");
  assert.match(agreementReport(unread, NOW), /\/w\/denied.*UNREAD.*EACCES/);

  const ageless = read([tool("v0.21.3")], { ageUnknown: true });
  assert.equal(ageless.readings[0].verdict, "unknown");
  assert.deepEqual(ageless.signals, []);
  const detached = read([tool(NOT_FOUND, { commit: "abc1234" })]);
  assert.equal(detached.signals.length, 1);
  assert.match(detached.signals[0].detail, /at no release \(abc1234\)/);
});

test("(6) the released-tag comparison puts v0.9.0 below v0.22.0, and a pre-release is not the newest", () => {
  assert.equal(read([tool("v0.9.0")]).signals.length, 1, "v0.9.0 is behind v0.22.0 (a lexical sort gets this backwards)");
  assert.equal(read([tool("v0.22.0")], { tags: ["v0.9.0", "v0.22.0", "v0.23.0-rc.1"] }).newest, "v0.22.0");
  assert.equal(read([worktree("/w/a", "0.22.0")]).readings[0].verdict, "current", "`0.22.0` (a package.json) and `v0.22.0` (a tag) are the same release");
});

test("(6) the tick's reader asks a child, says `not asked` for a host with no tool and never throws", () => {
  const asked = readToolAgreement(() => JSON.stringify({ now: NOW, result: read([tool("v0.22.0")]) }));
  assert.ok(asked !== undefined && !isUnreadable(asked), "the agreement was read");
  assert.equal(asked.result.newest, "v0.22.0");
  assert.equal(readToolAgreement(() => JSON.stringify({ asked: false })), undefined);
  assert.deepEqual(readToolAgreement(() => { throw new Error("timed out"); }), { unreadable: "the tool version agreement" });
  assert.deepEqual(readToolAgreement(() => "not json"), { unreadable: "the tool version agreement" });
});

test("the worktree reader reads THROUGH node_modules, tells none from unreadable, and the project's `main` says whether the dependency is declared", () => {
  const directory = mkdtempSync(join(SCRATCH, "wt-"));
  assert.deepEqual(readWorktree(directory), { kind: "worktree", runner: directory, resolved: NOT_FOUND, declared: true }, "no node_modules/agent-org is none");
  mkdirSync(join(directory, "node_modules", "agent-org"), { recursive: true });
  writeFileSync(join(directory, "node_modules", "agent-org", "package.json"), JSON.stringify({ name: "agent-org", version: "0.7.8" }));
  assert.equal((readWorktree(directory, { declared: false }) as ResolvedWorktree).resolved, "0.7.8");
  writeFileSync(join(directory, "node_modules", "agent-org", "package.json"), "{ not json");
  assert.ok((readWorktree(directory) as UnreadableCopy).unreadable, "a copy that cannot be parsed is UNREAD, not none");

  const pinned = (manifest: object) => mainDeclaresAgentOrg("/unused", () => JSON.stringify(manifest));
  assert.equal(pinned({ devDependencies: { "agent-org": "github:a11ign/agent-org#semver:^0.7.0" } }), true);
  assert.equal(pinned({ devDependencies: { tsx: "^4" } }), false, "the removal row has merged");
  assert.equal(mainDeclaresAgentOrg("/unused", () => { throw new Error("no origin/main"); }), true, "an unreadable main is the version comparison, not a silence");
});

test("the CI reader: the lockfile's version while it is pinned, the resolver line after, UNKNOWN for a run that names neither, and a log is read once", () => {
  const host = createFakeCodeHost();
  withCodeHost(host, () => {
    const { plumbing } = host.rowsWorld.tail;
    const logReads = () => host.rowsWorld.calls.filter((call) => call.startsWith("ciRunLogOf")).length;
    plumbing.ciRuns.set("a11ign/a11ign", { id: 77, sha: "a".repeat(40), createdAt: "2026-10-04T10:00:00Z", event: "merge_group" });
    plumbing.runLogs.set(77, "setup\nagent-org resolved v0.22.0\ndone");
    const commit = "b".repeat(40);
    const lock = `  agent-org@https://codeload.github.com/a11ign/agent-org/tar.gz/${commit}:\n    resolution: {}`;
    assert.equal(lockedCommit(lock), commit);
    const where = { checkout: "/c", tool: "/t", repo: "a11ign/a11ign" };
    const pinned = readLastCiRun(where, { git: () => lock, toolGit: () => JSON.stringify({ version: "0.7.8" }) }) as PinnedCiRun;
    assert.equal(pinned.version, "0.7.8");
    assert.match(pinned.runner, /#77, aaaaaaa, 2026-10-04\)/, "the run is named by its event, id, short commit and day");
    assert.equal(logReads(), 0, "the lockfile answered, so no log was downloaded");

    const memoPath = join(SCRATCH, "memo.json");
    const memo = memoFile(memoPath);
    const noLock = () => { throw new Error("path 'pnpm-lock.yaml' does not exist"); };
    for (let i = 0; i < 3; i += 1) assert.equal((readLastCiRun(where, { git: noLock, toolGit: noLock, memo }) as CiRunVersion).version, "v0.22.0");
    assert.equal(logReads(), 1, "a finished run's log is read once");
    assert.match(readFileSync(memoPath, "utf8"), /"77":"v0\.22\.0"/);

    plumbing.runLogs.set(77, "no resolver here");
    assert.deepEqual((readLastCiRun(where, { git: noLock, toolGit: noLock }) as NullableCiRunVersion).version, NOT_FOUND, "the run names no version");
    plumbing.runLogs.set(77, "");
    assert.deepEqual((readLastCiRun(where, { git: noLock, toolGit: noLock }) as NullableCiRunVersion).version, NOT_FOUND, "an expired log is an answer about the run");
    plumbing.runLogs.set(77, new Error("HTTP 403 rate limit"));
    const refused = readLastCiRun(where, { git: noLock, toolGit: noLock }) as UnreadableCiRun;
    assert.match(refused.unreadable ?? "", /HTTP 403 rate limit/, "any other refusal is UNREAD and says why");
    assert.match(refused.runner, /#77/, "and keeps the run's name");
    assert.ok(RESOLVER_LINE.test("x agent-org resolved v1.2.3"));
  });
});

test("the release's date: the code host's, else null when it carries none, and a refusal is no date", () => {
  const host = createFakeCodeHost();
  withCodeHost(host, () => {
    const published = Date.parse("2026-10-04T20:15:29Z");
    host.rowsWorld.tail.plumbing.releases.set("o/r@v0.22.0", published);
    const noLocal = (arguments_: string[]) => (arguments_[0] === "ls-remote" ? "sha\trefs/tags/v0.22.0\n" : (() => { throw new Error("no such ref"); })());
    assert.deepEqual(library.readRemoteTags({ tool: "/t" }, { git: noLocal, repo: "o/r" }), { tags: ["v0.22.0"], newestCutAt: published }, "the checkout cannot say, so the release is the second source");
    host.rowsWorld.tail.plumbing.releases.set("o/r@v0.22.0", null);
    assert.equal(library.readRemoteTags({ tool: "/t" }, { git: noLocal, repo: "o/r" }).newestCutAt, null, "a release with no date parses to none");
    host.rowsWorld.tail.plumbing.releases.set("o/r@v0.22.0", new Error("HTTP 404"));
    assert.equal(library.readRemoteTags({ tool: "/t" }, { git: noLocal, repo: "o/r" }).newestCutAt, null, "and a refusal is none");
    assert.equal(library.readRemoteTags({ tool: "/t" }, { git: localTagAndDateGit, repo: "o/r" }).newestCutAt, 1759608926000, "the checkout's own date wins and the release is not asked");
  });
});

test("A11-160: the gh this module reads GitHub through is the code host's runner, asked with the 30 s cut, the 64 MiB buffer and the role's environment it has always had, and its stderr kept to the failure", () => {
  const host = createFakeCodeHost();
  const asked: unknown[] = [];
  const answers: string[][] = [];
  withCodeHost({ ...host, rows: { ...host.rows!, runnerWith: recordingRunnerWith(asked, answers) } }, () => {
    assert.equal(library.ghWith({ ATOMAUT_GH_ROLE: "reviewer" })(["api", "x"]), "out");
    assert.equal(library.defaultGh(["run", "view", "1"]), "out");
    assert.deepEqual(asked, [
      { env: { ATOMAUT_GH_ROLE: "reviewer" }, timeoutMs: 30_000, maxBuffer: 64 * 1024 * 1024, echo: false },
      { env: {}, timeoutMs: 30_000, maxBuffer: 64 * 1024 * 1024, echo: false },
    ], "the policy this module asks the code host for: the cut, the buffer, the overlay, and nothing let through to the terminal");
    assert.deepEqual(answers, [["api", "x"], ["run", "view", "1"]], "and the arguments are the caller's, whole");
  });
});
