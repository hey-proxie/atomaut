// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the rows come from the fake code host; the `gh` handed to the pilot is a stub that fails the run on any write and is reached only through the guarded `run`; wake.ts is imported for `addressed` only and its gh readers are never called here
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { forgetActivation } from "../../plugins/active.ts";
import { agentArguments, profileFor } from "../../worker-profile.ts";
import { addressed } from "../../wake/fyi-queue.ts";
import { REPO } from "../../project/project-identity.ts";
import { memoryClaimGit } from "../../row-claim/claim-git-memory.test.support.ts";
import {
  MEASUREMENT_TAIL, assertGhRead, earlyRefusal, fleetAnswerOf, launchArguments, normalizeArgv, pilotRowsOf, runAcceptance, runPilot, isSuccessful, userTurn,
} from "./headless-pilot.ts";
import { CAPS, CLAUDE_VERSION, EVEN_ROW, NAMED_ON, SESSION_ID, folders, issue, options, refusedWith, rowBody, seededHost, validIssues, type Issues } from "./headless-pilot.test.support.ts";
import type { ProfileFields } from "./headless-pilot.types.ts";
import { memoryProcesses } from "./headless-pilot-processes.test.support.ts";
import type { Play } from "./headless-pilot-processes.types.ts";

/**
 * The pilot reads the host file named by ATOMAUT_HOST, so run this file through rstest with that variable set to the checkout's host.json.
 * No program starts: git is the in-memory one a claim is tested over and `claude` and the shell are `headless-pilot-processes.test.support.ts`.
 * `headless-pilot.e2e.test.ts` runs the pilot over real ones.
 */

/**
 * The private-tmp guard fails a file that leaves a fixture behind, so every root is removed when the file ends.
 */
const roots: string[] = [];
afterEach(() => forgetActivation());
after(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });

/** A fixture of the row whose fake claude succeeds, after the one headless run it makes: `launch` is that run's launch. */
async function succeededRun() {
  const rig = fixture(validIssues());
  rig.play("success", "pass");
  await runPilot(options(), rig.deps);
  const [launch] = rig.launches();
  return { rig, launch: launch! };
}

/**
 * A clone in memory, the rows in the fake code host and the processes a run starts.
 * @param issues the rows to seed in the fake code host, keyed by number
 */
function fixture(issues: Issues) {
  const root = mkdtempSync(join(tmpdir(), "headless-pilot-test-"));
  roots.push(root);
  const checkout = join(root, "checkout");
  const memory = memoryClaimGit();
  memory.clone(checkout, { "README.md": "x\n" });
  const gitCalls: string[][] = [];
  const git = (arguments_: string[]) => { gitCalls.push(arguments_); return memory.git(root, ...arguments_); };
  const host = seededHost(issues);
  const places = folders(root, checkout);
  let next: Play = { subtype: "success", accept: "pass", exit: 0 };
  const play = (subtype: string, accept: "pass" | "fail", exit = 0) => { next = { subtype, accept, exit }; };
  const claudeBin = join(root, "bin", "claude");
  const processes = memoryProcesses({ claudeBin, configDir: places.configDir, play: () => next });
  const dependencies = { ...places, gh: host.ghStub, git, spawn: processes.spawn, claudeBin };
  const worktree = join(places.scratch, `wt-${EVEN_ROW}`);
  const listed = () => memory.git(checkout, "worktree", "list", "--porcelain");
  const branches = () => memory.git(checkout, "for-each-ref", "--format=%(refname:short)", "refs/heads");
  return { root, deps: dependencies, play, gitCalls, worktree, listed, branches, ...host, ...processes };
}

test("the arguments claude is launched with EQUAL agentArgs(profile, { headless }) for the per-row engineer profile, with the given caps", async () => {
  const { launch } = await succeededRun();
  const profile = profileFor("ready-row-unclaimed") as ProfileFields;
  assert.deepEqual(launch.args, agentArguments(profile, { headless: CAPS }), "a script that built its own flags is red");
  assert.equal(launch.args[launch.args.indexOf("--max-turns") + 1], "40");
  assert.equal(launch.args[launch.args.indexOf("--max-budget-usd") + 1], "2.5");
  assert.notDeepEqual(launch.args, agentArguments(profile, { headless: { maxTurns: 41, maxBudgetUsd: 2.5 } }));
  assert.notDeepEqual(launch.args, agentArguments(profile));
  assert.deepEqual(launchArguments(CAPS), launch.args);
});

test("the order is the pane worker's first-contact order for the row (addressed() with the spawned facts) plus the measurement tail", async () => {
  const { rig, launch } = await succeededRun();
  const sent = JSON.parse(String(launch.options.input).trim());
  assert.equal(sent.type, "user");
  const claimed = { row: EVEN_ROW, branch: `pilot/headless-${EVEN_ROW}`, launchDir: rig.worktree, worktree: rig.worktree };
  const paneForm = addressed({ session: `pilot-${EVEN_ROW}`, prompt: "", title: `row ${EVEN_ROW}`, cause: "ready-row-unclaimed" }, `pilot-${EVEN_ROW}`, { spawned: claimed, engineers: [] });
  assert.equal(sent.message.content, `${paneForm}\n\n${MEASUREMENT_TAIL}`);
  assert.ok(sent.message.content.includes(`Row #${EVEN_ROW}: row ${EVEN_ROW} has been claimed for you`), "positive control: the pane worker's sentence is in it");
  assert.ok(sent.message.content.includes("read `.agent-org/roles/engineer.md`") || /engineer\.md/.test(sent.message.content));
  assert.equal(userTurn("a\nb"), `${JSON.stringify({ type: "user", message: { role: "user", content: "a\nb" } })}\n`);
});

test("each refusal fires for its own input and is silent for the same input made valid", async () => {
  const baseline = fixture(validIssues());
  const ok = await runPilot(options({ dryRun: true }), baseline.deps);
  assert.equal(refusedWith(ok), null, "positive control for all of them: an even, named, unclaimed, fleet-free row passes");

  const cases: [string, any, Record<number, any>][] = [
    ["odd-row", options({ row: EVEN_ROW + 1 }), { ...validIssues(), [EVEN_ROW + 1]: issue(EVEN_ROW + 1) }],
    ["not-named", options({ row: 4304 }), { ...validIssues(), 4304: issue(4304) }],
    ["claimed", options(), { ...validIssues(), [EVEN_ROW]: issue(EVEN_ROW, { labels: ["lane:any", "session:worker-9"] }) }],
    ["fleet", options(), { ...validIssues(), [EVEN_ROW]: issue(EVEN_ROW, { body: rowBody("Yes -- needs the lab.") }) }],
    ["fleet", options(), { ...validIssues(), [EVEN_ROW]: issue(EVEN_ROW, { body: rowBody("").replace(/## Fleet[^]*/, "") }) }],
    ["missing-cap", options({ caps: { maxTurns: 40 } }), validIssues()],
    ["missing-cap", options({ caps: { maxBudgetUsd: 2.5 } }), validIssues()],
    ["not-open", options(), { ...validIssues(), [EVEN_ROW]: issue(EVEN_ROW, { state: "CLOSED" }) }],
  ];
  for (const [expected, options_, issues] of cases) await assertRefusedUnlaunched(expected, options_, issues);
  const other = fixture({ ...validIssues(), [EVEN_ROW]: issue(EVEN_ROW, { labels: ["lane:any", "ready"] }) });
  const got = await runPilot(options({ dryRun: true }), other.deps);
  assert.equal(refusedWith(got), null);
});

async function assertRefusedUnlaunched(expected: string, options_: any, issues: Parameters<typeof fixture>[0]) {
  const rig = fixture(issues);
  const got = await runPilot({ ...options_, dryRun: true }, rig.deps);
  assert.equal(refusedWith(got), expected, `${expected} must fire`);
  assert.equal(rig.launches().length, 0);
}

test("the pure refusals, one by one: early, fleet answer, Pilot-rows line, flag spelling", () => {
  assert.equal(earlyRefusal({ row: 4300, caps: CAPS, namedOn: 1 }), null);
  assert.equal(earlyRefusal({ row: 4301, caps: CAPS, namedOn: 1 })?.refusal, "odd-row");
  assert.equal(earlyRefusal({ row: 4300, caps: {}, namedOn: 1 })?.refusal, "missing-cap");
  assert.equal(fleetAnswerOf(rowBody("No -- x")), "no");
  assert.equal(fleetAnswerOf(rowBody("Yes -- x")), "yes");
  assert.equal(fleetAnswerOf(rowBody("Nobody knows")), null, "'Nobody' is not No");
  assert.deepEqual(pilotRowsOf("x\nPilot-rows: #4300, 4302 and 4304\ny"), [4300, 4302, 4304]);
  assert.equal(pilotRowsOf("no line"), null);
  assert.equal(pilotRowsOf("Pilot-rows: 4300\nPilot-rows: 4302"), null, "two lines are ambiguous, not merged");
  assert.deepEqual(normalizeArgv(["--row", "4300", "--dry-run", "--max-turns=5", "--named-on", "9"]), ["--row=4300", "--dry-run", "--max-turns=5", "--named-on=9"]);
});

test("success is true only when the result is `success` AND the Acceptance exited 0; a cap stop is written as false, never dropped", async () => {
  const cases: [string, "pass" | "fail", boolean][] = [
    ["success", "pass", true],
    ["error_max_turns", "pass", false],
    ["success", "fail", false],
    ["error_max_budget_usd", "fail", false],
  ];
  for (const one of cases) await assertSuccessRecorded(one);
  assert.equal(isSuccessful("success", 0), true);
  assert.equal(isSuccessful("success", null), false);
  assert.equal(isSuccessful(null, 0), false);
});

async function assertSuccessRecorded([subtype, accept, expected]: [string, "pass" | "fail", boolean]) {
  const rig = fixture(validIssues());
  rig.play(subtype, accept, subtype === "success" ? 0 : 1);
  const got: any = await runPilot(options(), rig.deps);
  const written = JSON.parse(readFileSync(join(rig.deps.recordDir, `${EVEN_ROW}.json`), "utf8"));
  assert.equal(written.success, expected, `${subtype} + acceptance ${accept}`);
  assert.equal(written.resultSubtype, subtype);
  assert.equal(written.acceptanceExitCode, accept === "pass" ? 0 : 1);
  assert.equal(written.exitCode, subtype === "success" ? 0 : 1);
  assert.deepEqual(got.record, written);
}

test("the record carries the fields the row names, with the trace store's dollars beside the CLI's unused figure", async () => {
  const rig = fixture(validIssues());
  const got: any = await runPilot(options(), rig.deps);
  const record = got.record;
  assert.equal(record.row, EVEN_ROW);
  assert.equal(record.sessionId, SESSION_ID);
  assert.equal(record.claudeVersion, CLAUDE_VERSION);
  assert.deepEqual(record.caps, CAPS);
  assert.equal(record.numTurns, 6);
  assert.equal(record.cliTotalCostUsd, 0.123);
  assert.ok(Math.abs(record.traceCostUsd - 0.014) < 1e-9, `trace cost ${record.traceCostUsd}`);
  assert.equal(record.traceApiCalls, 3);
  assert.equal(record.unpricedTurns, 1);
  assert.notEqual(record.traceCostUsd, record.cliTotalCostUsd, "the two figures are different readings and are kept apart");
  const missing = fixture(validIssues());
  const none: any = await runPilot(options(), { ...missing.deps, configDir: join(missing.root, "elsewhere") });
  assert.equal(none.record.traceCostUsd, null);
});

test("a second run of a row renames the first record aside rather than overwriting it", async () => {
  const rig = fixture(validIssues());
  await runPilot(options(), rig.deps);
  rig.play("error_max_turns", "fail", 1);
  await runPilot(options(), rig.deps);
  assert.equal(readdirSync(rig.deps.recordDir).length, 2);
  const recordPath = join(rig.deps.recordDir, `${EVEN_ROW}.json`);
  assert.equal(JSON.parse(readFileSync(recordPath, "utf8")).success, false);
});

test("the code host is handed a runner that refuses every write before it reaches gh", async () => {
  const { rig } = await succeededRun();
  assert.deepEqual(rig.snapshotAsks.map((ask) => [ask.repo, ask.number]), [[REPO, EVEN_ROW], [REPO, NAMED_ON]], "positive control: the rows WERE read through the code host, so 'only reads' is not vacuous");
  for (const ask of rig.snapshotAsks) {
    for (const write of [["issue", "edit", "1", "--add-label", "x"], ["issue", "comment", "1", "-b", "x"], ["pr", "create"], ["api", "-X", "POST", "repos/a/b/issues"], ["api", "repos/a/b/issues", "-f", "title=x"]]) {
      assert.throws(() => ask.run(write), /read-only against the org/, `gh ${write.join(" ")}`);
    }
  }
  assert.equal(rig.ghCalls.length, 0, "no refused write reached the program");
  rig.snapshotAsks[0]!.run(["issue", "view", "1", "--json", "body"]);
  assert.deepEqual(rig.ghCalls, [["issue", "view", "1", "--json", "body"]], "CONTROL: a read passes the guard and reaches the program");
});

test("claude is started in the worktree, with a push address that points at nothing and a limit on how long it may hang", async () => {
  const { rig, launch } = await succeededRun();
  assert.equal(launch.options.cwd, rig.worktree);
  const environment = launch.options.env!;
  assert.deepEqual([environment.GIT_CONFIG_COUNT, environment.GIT_CONFIG_KEY_0, environment.GIT_CONFIG_VALUE_0], ["1", "remote.origin.pushurl", "headless-pilot-refuses-push"]);
  assert.equal(launch.options.timeout, 180 * 60_000);
});

test("a run asks git for exactly these, in this order: fetch, a worktree off origin/main, its removal, a prune and the branch's deletion", async () => {
  const { rig } = await succeededRun();
  const branch = `pilot/headless-${EVEN_ROW}`;
  const asked = [["fetch", "--quiet", "origin", "main"], ["worktree", "add", "-B", branch, rig.worktree, "origin/main"],
    ["worktree", "remove", "--force", rig.worktree], ["worktree", "prune"], ["branch", "-D", branch]];
  assert.deepEqual(rig.gitCalls, asked.map((arguments_) => ["-C", rig.deps.checkout, ...arguments_]));
});

const noExitStatus = () => ({ status: null, stdout: "" });

test("an Acceptance whose shell gave no exit status is not one that passed", () => {
  assert.equal(runAcceptance(["test -f a"], "/nowhere", noExitStatus), 1);
});

test("assertGhRead refuses a write and passes a read", () => {
  for (const write of [["issue", "edit", "1", "--add-label", "x"], ["issue", "comment", "1", "-b", "x"], ["pr", "create"], ["api", "-X", "POST", "repos/a/b/issues"],
    ["api", "repos/a/b/issues", "-f", "title=x"], ["api", "--method", "PATCH", "x"], ["api", "x", "--input", "f.json"]]) {
    assert.throws(() => assertGhRead(write), /read-only against the org/, `gh ${write.join(" ")}`);
  }
  for (const read of [["issue", "view", "1", "--json", "body"], ["api", "repos/a/b/issues/1"], ["api", "-X", "GET", "x"]]) assert.doesNotThrow(() => assertGhRead(read));
});

test("the stub itself fails on a write (the negative control for the stub)", () => {
  const rig = fixture(validIssues());
  for (const write of [["issue", "edit", "1"], ["issue", "comment", "1"], ["pr", "create"]]) assert.throws(() => rig.ghStub(write), /a write reached the org/);
  assert.doesNotThrow(() => rig.ghStub(["issue", "view", String(EVEN_ROW)]));
});

test("a run that fails, and one whose claude cannot start, each leave no worktree, no folder and no branch behind", async () => {
  for (const [subtype, accept, exit] of [["success", "pass", 0], ["error_max_turns", "fail", 1]] as const) await assertNothingLeft(subtype, accept, exit);
  const rig = fixture(validIssues());
  const got: any = await runPilot(options(), { ...rig.deps, claudeBin: join(rig.root, "no-such-claude") });
  assert.equal(got.record.success, false);
  assert.ok(got.record.launchError);
  assert.equal(existsSync(rig.worktree), false);
  assert.doesNotMatch(rig.listed(), /wt-4300/);
});

async function assertNothingLeft(subtype: string, accept: "pass" | "fail", exit: number) {
  const rig = fixture(validIssues());
  rig.play(subtype, accept, exit);
  await runPilot(options(), rig.deps);
  assert.equal(rig.launches()[0]!.options.cwd, rig.worktree, "positive control: the run happened in the worktree");
  assert.equal(existsSync(rig.worktree), false, `${subtype}: worktree removed`);
  assert.doesNotMatch(rig.listed(), /wt-4300/);
  assert.equal(rig.branches(), "main\n", "and so is its branch");
}

test("a leftover worktree path is refused, not deleted", async () => {
  const rig = fixture(validIssues());
  mkdirSync(rig.worktree, { recursive: true });
  const got = await runPilot(options(), rig.deps);
  assert.equal(refusedWith(got), "worktree-exists");
  assert.equal(existsSync(rig.worktree), true);
  assert.equal(rig.launches().length, 0);
});

test("--dry-run launches nothing, makes no worktree and prints the arguments and the first 20 lines of the order", async () => {
  const rig = fixture(validIssues());
  const printed: string[] = [];
  const got: any = await runPilot(options({ dryRun: true }), { ...rig.deps, out: (line: string) => { printed.push(line); } });
  assert.equal(rig.launches().length, 0, "the fake claude recorded zero invocations");
  assert.equal(existsSync(rig.worktree), false);
  assert.equal(existsSync(rig.deps.recordDir), false);
  assert.deepEqual(got.args, launchArguments(CAPS));
  assert.ok(printed[0].startsWith("claude ") && printed[0].includes("--max-turns") && printed[0].includes("\"40\""));
  assert.ok(printed.length <= 22 && printed.length > 3, `${printed.length} lines`);
  assert.ok(printed.some((line) => line.includes(`Row #${EVEN_ROW}`)));
  await runPilot(options(), rig.deps);
  assert.equal(rig.launches().length, 1);
});
