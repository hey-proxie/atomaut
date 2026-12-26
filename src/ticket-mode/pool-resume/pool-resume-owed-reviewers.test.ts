// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the code host, the reviewer and the restart reads are injected fakes; nothing is spawned
/** HEY-382: the reviewer look a boot or a herdr restart owes survives an instance restart */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { programStandIns } from "../pool/fixtures/program-stand-ins.test.support.ts";
import { rememberReviewers } from "../pool-reviewers/pool-reviewers.ts";
import { reviewerRestartsOf } from "../reviewer-after-restart/restart-reviewers.ts";
import { loadReviewerGate, REVIEWER_LOGIN } from "../reviewer-port/reviewer-port.ts";
import { resumeAfterRestart } from "./pool-resume.ts";
import type { RestartReads } from "./restart-reading.types.ts";
import { restartsPath, settleOwed } from "./restart-reading.ts";
import type { RestartsFileContent, StopPoint, Release, OnPullUrl } from "./pool-resume-owed-reviewers.types.ts";

const REPO = "a11ign/nbl-ui-netbox";
const HEAD = "h1";
const ANSWERED = { replies: [{ author: "worker-bot", url: "https://example.test/c1", text: "fixed in the description" }] };

/** A call held until the test lets it go; `reached` settles when it is made. */
function held() {
  const inside = stuck();
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  return { reached: inside.reached, release: () => release(), wait: (): Promise<void> => { void inside.call(); return released; } };
}

/** A call of the first instance that never answers, as when the board is replaced during it; `reached` settles when it is made. */
function stuck() {
  const { promise: reached, resolve: arrive } = Promise.withResolvers<void>();
  return { reached, call: (): Promise<never> => { arrive(); return new Promise<never>(() => {}); } };
}

/** A board with the reviewer on, on a clock and restart reads a test moves; `instance` is one more board process over the same state folder, reviewer memory, code host and reviewer. */
async function board() {
  await loadReviewerGate();
  const moved = { boot: "boot-1", herdr: "1", now: 100_000 };
  const restartReads: RestartReads = { bootId: () => moved.boot, herdrStart: () => moved.herdr };
  const fixture = poolFixture({ tickets: { reviewer: "atomic", drafts: false }, restartReads });
  const host = createFakeCodeHost();
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const instance = (over: Partial<Parameters<typeof newPoolContext>[1]> = {}): PoolContext => newPoolContext(fixture.store, { settings: fixture.settings,
    source: { assigned: async () => [], read: async () => { throw new Error("unused"); }, download: async () => [] }, codeHost: host,
    ...programStandIns(), hook: { node: "n", bin: "b" }, restartReads, reviewer, herdr: fixture.herdr.run, now: () => moved.now, ...over });
  const open = (number: number): string => host.seedPull(REPO, number, { head: HEAD, settled: true, trust: "inside" }).url;
  const restartHerdr = (): void => { moved.herdr = String(Number(process.hrtime.bigint() / 1000n) - 50_000_000); };
  const reboot = (): void => { moved.boot = "boot-2"; };
  return { moved, fixture, host, reviewer, instance, open, restartHerdr, reboot };
}

type Board = Awaited<ReturnType<typeof board>>;

/**
 * One watch pass of `ctx` that does not wait for the reviewer look it starts.
 * @param context The pool context.
 */
const passOf = async (context: PoolContext): Promise<void> => void await resumeAfterRestart(context, new Map());

/**
 * One watch pass of `ctx`, and the reviewer look it starts.
 * @param context The pool context.
 */
const wholePass = async (context: PoolContext): Promise<void> => {
  await passOf(context);
  await reviewerRestartsOf(context);
};

const record = (context: PoolContext) => JSON.parse(readFileSync(restartsPath(context), "utf8")) as RestartsFileContent;

/** The code host of `run`, whose reads of `stops`'s pull request go to `stops.call` first. */
const hostStoppingAt = (run: Board, stops: StopPoint) => ({ ...run.host,
  readReviewState: async (...arguments_: Parameters<Board["host"]["readReviewState"]>) => {
    if (arguments_[0] === stops.url()) await stops.call();
    return run.host.readReviewState(...arguments_);
  } });

/** A first instance of `run` whose look after a `restart` is stopped for good at the read of pull request 1, whose re-review that restart took. */
async function replacedDuringLook(run: Board, restart: Release) {
  const url = run.open(1);
  const stop = stuck();
  const first = await firstInstance(run, { codeHost: hostStoppingAt(run, { url: () => url, call: stop.call }) });
  underRereview(run, first, url);
  restart();
  await passOf(first);
  await stop.reached;
  return { url, first };
}

/**
 * The head of `url` has a block on `run`'s code host, and `ctx` remembers a re-review of it started shortly before the restart.
 * @param run The board.
 * @param context The pool context.
 * @param url The pull request.
 */
function underRereview(run: Board, context: PoolContext, url: string): void {
  const { host } = run;
  host.pullAt(url)!.reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: HEAD, at: 1000 }];
  context.reviewerStarted.add(`${url}@${HEAD}`);
  context.reviewerRereviewed.add(`${url}@${HEAD}`);
  context.reviewerMemory.looks.set(`${url}@${HEAD}`, { at: 2000, body: "", rereview: ANSWERED });
  rememberReviewers(context);
}

/** A first instance of `run`, made with `over`, that has read its own start over a board with nothing started yet. */
async function firstInstance(run: Board, over: Partial<Parameters<typeof newPoolContext>[1]> = {}): Promise<PoolContext> {
  const context = run.instance(over);
  await wholePass(context);
  return context;
}

for (const [name, restart] of [["herdr restart", (run: Board) => run.restartHerdr()], ["boot", ({ reboot, restartHerdr }: Board) => { reboot(); restartHerdr(); }]] as const) {
  test(`HEY-382: a re-review a ${name} took is started by the instance that replaces the one still looking, once, with the lost one's brief`, async () => {
    const run = await board();
    const { url } = await replacedDuringLook(run, () => restart(run));
    const second = run.instance();
    await wholePass(second);
    assert.deepEqual(run.reviewer.started, [{ pr: url, head: HEAD }]);
    assert.deepEqual(run.reviewer.briefs[0]?.rereview, ANSWERED);
    assert.equal(record(second).reviewers, undefined, "the look ended, so nothing is owed");
    run.reviewer.wrote({ pr: url, head: HEAD }, null);
    await wholePass(run.instance());
    assert.equal(run.reviewer.started.length, 1, "a further instance starts none");
  });
}

test("HEY-382: a first reviewer whose restored pane shows no agent but reads working is started again by the new instance", async () => {
  const run = await board();
  const url = run.open(1);
  const stop = stuck();
  const first = await firstInstance(run, { codeHost: hostStoppingAt(run, { url: () => url, call: stop.call }) });
  const ref = { pr: url, head: HEAD };
  await run.reviewer.start(ref);
  first.reviewerStarted.add(`${url}@${HEAD}`);
  first.reviewerMemory.looks.set(`${url}@${HEAD}`, { at: 2000, body: "" });
  first.reviewerMemory.heads.set("reviewer-1", HEAD);
  rememberReviewers(first);
  run.restartHerdr();
  await passOf(first);
  await stop.reached;
  const listing = JSON.stringify({ result: { workspaces: [{ label: "reviewer-1", workspace_id: "w9", agent_status: "unknown" }] } });
  await wholePass(run.instance({ herdr: (arguments_: string[]) => (arguments_.includes("list") && arguments_.includes("workspace") ? listing : run.fixture.herdr.run(arguments_)) }));
  assert.deepEqual(run.reviewer.started, [ref, ref]);
});

test("HEY-382: of two lost re-reviews the first instance restarted one, and the new instance starts only the other", async () => {
  const run = await board();
  const [one, two] = [run.open(1), run.open(2)];
  const stop = stuck();
  const first = await firstInstance(run, { codeHost: hostStoppingAt(run, { url: () => two, call: stop.call }) });
  underRereview(run, first, one);
  underRereview(run, first, two);
  run.restartHerdr();
  await passOf(first);
  await stop.reached;
  assert.deepEqual(run.reviewer.started, [{ pr: one, head: HEAD }]);
  await wholePass(run.instance());
  assert.deepEqual(run.reviewer.started, [{ pr: one, head: HEAD }, { pr: two, head: HEAD }]);
});

/** A first instance of `run` replaced after its look recorded the re-review's start on pull request 1 and before the port answered; `since` is what happens before the new instance, made with `second`, looks. */
async function replacedDuringStart(run: Board, since: OnPullUrl, second: Partial<Parameters<typeof newPoolContext>[1]> = {}) {
  const url = run.open(1);
  const stop = stuck();
  const first = await firstInstance(run, { reviewer: { ...run.reviewer, start: stop.call } });
  underRereview(run, first, url);
  run.restartHerdr();
  await passOf(first);
  await stop.reached;
  since(url);
  await wholePass(run.instance(second));
  return url;
}

test("HEY-382: a re-review whose start was recorded and never answered is started by the new instance", async () => {
  const run = await board();
  const url = await replacedDuringStart(run, () => {});
  assert.deepEqual(run.reviewer.started, [{ pr: url, head: HEAD }]);
  assert.deepEqual(run.reviewer.briefs[0]?.rereview, ANSWERED);
});

test("HEY-382: a re-review that posted its review since its recorded start is left alone", async () => {
  const run = await board();
  await replacedDuringStart(run, (url) => {
    const pull = run.host.pullAt(url)!;
    pull.reviews = [...pull.reviews, { author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: HEAD, at: 100_001 }];
  });
  assert.deepEqual(run.reviewer.started, []);
});

test("HEY-382: a re-review that wrote its verdict since its recorded start is left alone", async () => {
  const run = await board();
  const file = join(temporaryDirectory("owed-reviewers-"), "verdict.md");
  await replacedDuringStart(run, () => writeFileSync(file, "a verdict\n"), { reviewer: { ...run.reviewer, verdictFileOf: () => file } });
  assert.deepEqual(run.reviewer.started, []);
});

test("HEY-382: a run settled while the look is under way leaves the owed look on the record", async () => {
  const run = await board();
  const { first } = await replacedDuringLook(run, run.restartHerdr);
  const owed = record(first).reviewers;
  writeFileSync(restartsPath(first), JSON.stringify({ ...record(first), owed: { "NBF-9": { restart: "herdr", at: 1 } } }));
  settleOwed(first, ["NBF-9"]);
  assert.equal(record(first).owed, undefined);
  assert.deepEqual(record(first).reviewers, owed);
  assert.equal(owed?.restart, "herdr");
});

test("HEY-382: the end of a first look leaves the debt of a second herdr restart, and the end of the second clears it", async () => {
  const run = await board();
  const url = run.open(1);
  const gates = [held(), held()];
  let reads = 0;
  const first = await firstInstance(run, { codeHost: hostStoppingAt(run, { url: () => url, call: () => gates[reads++]?.wait() ?? Promise.resolve() }) });
  underRereview(run, first, url);
  run.restartHerdr();
  await passOf(first);
  await gates[0]!.reached;
  run.moved.now += 1000;
  run.restartHerdr();
  await passOf(first);
  gates[0]!.release();
  await gates[1]!.reached;
  assert.deepEqual(record(first).reviewers, { restart: "herdr", at: 101_000 });
  gates[1]!.release();
  await reviewerRestartsOf(first);
  assert.equal(record(first).reviewers, undefined);
});

test("HEY-382: a later pass of the same instance while the look is under way starts no second look", async () => {
  const run = await board();
  const url = run.open(1);
  const gate = held();
  let listings = 0;
  const first = await firstInstance(run, { codeHost: hostStoppingAt(run, { url: () => url, call: gate.wait }), herdr: (arguments_: string[]) => {
    if (arguments_.includes("list") && arguments_.includes("workspace")) listings += 1;
    return run.fixture.herdr.run(arguments_);
  } });
  underRereview(run, first, url);
  run.restartHerdr();
  await passOf(first);
  await gate.reached;
  const listedByTheLook = listings;
  writeFileSync(restartsPath(first), JSON.stringify({ ...record(first), owed: { "NBF-9": { restart: "herdr", at: 1 } } }));
  await passOf(first);
  gate.release();
  await reviewerRestartsOf(first);
  assert.equal(listings, listedByTheLook, "each look lists herdr once, and no other one was made");
});

test("HEY-382: a look herdr gave no listing to keeps the debt, and the next instance looks again", async () => {
  const run = await board();
  const url = run.open(1);
  const first = await firstInstance(run, { herdr: (arguments_: string[]) => {
    if (arguments_.includes("list") && arguments_.includes("workspace")) throw new Error("herdr did not answer");
    return run.fixture.herdr.run(arguments_);
  } });
  first.reviewerStarted.add(`${url}@${HEAD}`);
  run.host.pullAt(url)!.reviews = [{ author: REVIEWER_LOGIN, state: "APPROVED", commit: HEAD, at: 1000 }];
  rememberReviewers(first);
  run.restartHerdr();
  await wholePass(first);
  assert.equal(record(first).reviewers?.restart, "herdr");
  const second = run.instance();
  await wholePass(second);
  assert.equal(record(second).reviewers, undefined);
});

test("HEY-382: a board told to stop during a look keeps the debt, although the call the stop ended lets the look finish", async () => {
  const run = await board();
  const url = run.open(1);
  let isStopping = false;
  const first = await firstInstance(run, { codeHost: hostStoppingAt(run, { url: () => url, call: async () => { if (isStopping) throw new Error("gh was ended by SIGTERM"); } }) });
  underRereview(run, first, url);
  run.restartHerdr();
  isStopping = true;
  first.fillState.stop();
  await wholePass(first);
  await wholePass(run.instance());
  assert.deepEqual(run.reviewer.started, [{ pr: url, head: HEAD }]);
});
