import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { CheckRecord } from "../after-merge/checks.ts";
import { afterMergeChecksPath, loadChecks, saveChecks } from "../after-merge/store.ts";
import { MAX_BOARD_CHECK_RUNS, MAX_RUN_TRIES, MIGRATION_BATCH } from "../after-merge/verify/check-runs.ts";
import { herdrName } from "../pool/pool.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { poolWorkSettled } from "../pool-settle/pool-settled-fixture.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import { ticketChecks } from "../queue-view/board-view.ts";
import { writersViewOf } from "../read-routes.ts";
import { writerDirectory } from "../ticket-source/ticket-paths.ts";
import type { SearchRoots } from "../wide-search/wide-search.types.ts";
import type { WorldOptions } from "./pool-check-runs.types.ts";

const HOUR = 60 * 60_000;
const LINE = "On the agents host after the release, the doctor shows one version.";
const EVIDENCE = "run the doctor on the host and quote the version line";

const settledAll = async (): Promise<void> => poolWorkSettled();

const check = (id: string, over: Partial<CheckRecord> = {}): CheckRecord => ({
  id, key: id.split("#", 1)[0], url: `https://linear.app/a11ign/issue/${id.split("#", 1)[0]}`, line: LINE, owner: null, runner: "agent", evidence: EVIDENCE, listedAt: 1000, state: "open", ...over,
});

/**
 * A sweep and a tick on a world with several installed agent checks: the runs the board started for them.
 * @param board the test world the sweep and tick run on
 */
async function startedRuns(board: ReturnType<typeof world>) {
  await board.sweep();
  await board.tick();
  return board.writers();
}

/**
 * A pool over fakes whose clock `clock.at` the test moves, whose host names a ticket writer, and whose checks file holds `checks`; the queue's run log says which pull requests merged.
 * @param checks the after-merge checks the checks file starts with
 * @param options the fake world's settings
 * @param options.writer whether the host names a ticket writer
 * @param options.merged the run-log events of each pull request, by check key
 */
function world(checks: readonly CheckRecord[], { writer = true, merged = {} }: WorldOptions = {}) {
  const clock = { at: 10 * HOUR };
  const made = poolFixture({ keys: [], max: 3, now: () => clock.at, tickets: writer ? { writer: { run: "Run the a11ign:create-ticket skill for this request: {request}, in {dir}." } } : {} });
  const path = afterMergeChecksPath(made.settings.stateDir);
  saveChecks(path, { checks: Object.fromEntries(checks.map((one) => [one.id, one])) });
  made.store.set({ ...made.store.get(), runLog: merged });
  const writers = () => made.store.get().writers ?? [];
  const run = (id: string) => present(writers().find((one) => one.id === id), "the check run with that id");
  const sweep = async () => { await made.pool.refreshTracker(); await settledAll(); };
  const tick = async () => { await made.pool.tick(); await settledAll(); };
  const directoryOf = (id: string) => writerDirectory(made.settings, id);
  const answers = async (id: string, outcome: Record<string, unknown>) => {
    writeFileSync(join(directoryOf(id), "outcome.json"), JSON.stringify(outcome));
    made.status.set(herdrName(`writer-${id}`), "working");
    await tick();
    made.status.set(herdrName(`writer-${id}`), "idle");
    await tick();
  };
  return { ...made, clock, path, writers, run, sweep, tick, directoryOf, answers, checks: () => loadChecks(path).checks };
}

const MERGED_AT = 10 * HOUR - 2 * HOUR;
const mergedOther = (key: string): Record<string, readonly RunEvent[]> => ({ [key]: [{ kind: "merged", url: "https://github.com/a11ign/control/pull/9", at: MERGED_AT }] });

test("A11-302: an agent check whose change is installed is given to a verifier run on Sonnet that carries the check's line and evidence spec; one whose change is not installed waits", async () => {
  const board = world([check("A11-310#1"), check("A11-311#1")], { merged: { ...mergedOther("A11-310"), "A11-311": [{ kind: "merged", url: "https://github.com/a11ign/control/pull/10", at: 10 * HOUR - 5 * 60_000 }] } });
  await board.sweep();
  assert.deepEqual(board.writers().map(({ mode, checks, model, effort }) => [mode, checks, model, effort]), [["verify", ["A11-310#1"], "sonnet", "medium"]], "A11-311 merged five minutes ago: not installed yet");
  assert.equal(board.checks()["A11-310#1"].verifier?.tries, 1);
  assert.equal(board.checks()["A11-311#1"].verifier, undefined);
  await board.tick();
  const [started] = board.writers();
  assert.equal(started.phase, "running", "the board started the run");
  const brief = readFileSync(join(board.directoryOf(started.id), "brief.md"), "utf8");
  assert.match(brief, /# Verify an After-merge check: A11-310#1/);
  assert.equal(board.herdr.envs.get(started.pane ?? "")?.ATOMAUT_TICKET_HOST, "/work/.agent-org/host.json", "`ticket:card` in this run reads this board's queue (HEY-15)");
  assert.equal(board.herdr.envs.get(started.pane ?? "")?.ATOMAUT_TICKET, undefined, "and the run is still no ticket's");
  assert.ok(brief.includes(`> ${LINE}`), "the line is quoted");
  assert.ok(brief.includes(EVIDENCE), "and the plan's evidence spec");
  assert.match(brief, /## Where the evidence lies\n[\s\S]*Its worktrees:\*\* none is left on this host\./, "and where the evidence lies (HEY-482)");
  const rootsFile = join(board.directoryOf(started.id), "search-roots.json");
  const guarded = JSON.parse(readFileSync(rootsFile, "utf8")) as SearchRoots;
  assert.ok(guarded.guarded.includes(board.settings.worktreeRoot), "a verifier run is given the folders it may not search (HEY-482)");
  assert.match(brief, /A11-310 \(https:\/\/linear\.app\/a11ign\/issue\/A11-310\)/);
  const startedRun = join(board.directoryOf(started.id), "writer-run");
  assert.deepEqual(JSON.parse(readFileSync(startedRun, "utf8")), { mode: "verify", tools: [] }, "it may file no ticket");
  assert.ok(board.herdr.calls.some((commandArguments) => commandArguments.includes("--model") && commandArguments[commandArguments.indexOf("--model") + 1] === "sonnet"), "the agent starts on Sonnet");
  board.clock.at += 2 * HOUR;
  await board.sweep();
  assert.equal(board.writers().length, 2, "once A11-311's change is installed it is given to a run too");
});

/**
 * A world whose one installed agent check has been given to a verifier run that answered `outcome`: the world, the run's id and the check as it now is.
 * @param outcome the result the verifier run writes
 */
async function verifierAnswers(outcome: Record<string, unknown>) {
  const board = world([check("A11-310#1")], { merged: mergedOther("A11-310") });
  const id = await startVerifier(board);
  await board.answers(id, outcome);
  return { board, id, after: board.checks()["A11-310#1"] };
}

/**
 * A sweep and a tick on a world holding one installed agent check: the id of the verifier run that started for it.
 * @param board the test world the sweep and tick run on
 */
async function startVerifier(board: ReturnType<typeof world>): Promise<string> {
  await board.sweep();
  await board.tick();
  return board.writers()[0].id;
}

test("A11-302: a verifier run that records passed closes its check with the evidence, through the after-merge route, and files no follow-up", async () => {
  const { board, id, after } = await verifierAnswers({ kind: "passed", evidence: "the doctor on the host shows 0.5.0 on every line (14:02)" });
  assert.deepEqual([after.state, after.result, after.closedBy, after.closedAt], ["passed", "the doctor on the host shows 0.5.0 on every line (14:02)", "agent", 10 * HOUR]);
  assert.equal(board.run(id).phase, "finished");
  assert.equal(board.run(id).failure, undefined);
  await board.sweep();
  assert.equal(board.writers().length, 1, "a pass starts no follow-up");
  assert.equal(board.checks()["A11-310#1"].followUp, undefined);
});

test("A11-302: a verifier run that records failed closes its check failed, and the board files the follow-up through the ticket writer", async () => {
  const { board, after } = await verifierAnswers({ kind: "failed", evidence: "the doctor still reports 0.4.1 on the second host" });
  assert.deepEqual([after.state, after.result, after.closedBy], ["failed", "the doctor still reports 0.4.1 on the second host", "agent"]);
  await board.sweep();
  const followUp = present(board.writers().find((one) => one.mode === "quick"), "the quick-mode run of the board");
  assert.ok(followUp !== undefined, "a follow-up request is queued for the ticket writer");
  assert.equal(followUp.agent, "board", "the board's own request, so it waits its 5 minutes like an agent's (HEY-284)");
  assert.equal(followUp.request, ["Follow-up to A11-310: its after-merge check failed.", "", `The check: ${LINE}`, "What was seen: the doctor still reports 0.4.1 on the second host", "", "Related: A11-310."].join("\n"));
  assert.equal(board.checks()["A11-310#1"].followUp, followUp.id, "the check records the request that follows it up");
  await board.sweep();
  assert.equal(board.writers().filter((one) => one.mode === "quick").length, 1, "decided once");
});

test("A11-302: a failed check with no ticket writer on the machine keeps its follow-up undecided, and says so on the ticket", async () => {
  const board = world([check("A11-310#1")], { writer: false, merged: mergedOther("A11-310") });
  await board.answers(await startVerifier(board), { kind: "failed", evidence: "nothing shows it" });
  await board.sweep();
  assert.deepEqual([board.checks()["A11-310#1"].state, board.checks()["A11-310#1"].followUp], ["failed", undefined]);
});

test("A11-302: a verifier run that ends with no usable result is tried again, and after the last try its check is closed failed, saying how the last ended", async () => {
  const board = world([check("A11-310#1")], { merged: mergedOther("A11-310") });
  await board.sweep();
  for (let attempt = 1; attempt <= MAX_RUN_TRIES; attempt += 1) await failVerifierTry(board, attempt);
  const closed = board.checks()["A11-310#1"];
  assert.deepEqual([closed.state, closed.closedBy], ["failed", "board"]);
  assert.match(closed.result ?? "", /^the verifier run ended without a result after 2 tries: a verifier run ends on "passed", "failed", "superseded", "cannot-run-here", "read-again" or "needs-work", not "perhaps"$/);
  assert.equal(board.writers().filter((one) => one.mode === "verify").length, MAX_RUN_TRIES, "no third run");
  await board.sweep();
  const followUp = present(board.writers().find((one) => one.mode === "quick"), "the quick-mode run of the board");
  assert.equal(followUp.request.split("\n", 1)[0], "Follow-up to A11-310: its after-merge check got no result.");
});

async function failVerifierTry(board: ReturnType<typeof world>, attempt: number): Promise<void> {
  await board.tick();
  const live = present(board.writers().find((one) => one.mode === "verify" && one.phase === "running"), "the running verifier run of the board");
  assert.equal(board.checks()["A11-310#1"].verifier?.tries, attempt);
  await board.answers(live.id, { kind: "perhaps", evidence: "x" });
  assert.match(board.run(live.id).failure ?? "", /a verifier run ends on "passed", "failed", "superseded", "cannot-run-here", "read-again" or "needs-work", not "perhaps"/);
  await board.sweep();
}

test("HEY-42: when the verifier run that held A11-282's check ends with no result, no other is started for it, and the board takes it on", async () => {
  const board = world([check("A11-282#1", { verifier: { run: "c-before", tries: 1 } })], { merged: mergedOther("A11-282") });
  await board.sweep();
  assert.deepEqual([board.writers().length, board.checks()["A11-282#1"].verifier?.run], [0, null]);
  await board.sweep();
  assert.deepEqual([board.checks()["A11-282#1"].runner, board.writers().length], ["board", 0]);
});

test("A11-302: a verifier run over its limit is ended, and a superseded result closes the check superseded with the reason", async () => {
  const board = world([check("A11-310#1"), check("A11-312#1")], { merged: { ...mergedOther("A11-310"), ...mergedOther("A11-312") } });
  const [first, second] = await startedRuns(board);
  await board.answers(first.id, { kind: "superseded", evidence: "that machine is no longer in use" });
  assert.deepEqual([board.checks()["A11-310#1"].state, board.checks()["A11-310#1"].result], ["superseded", "that machine is no longer in use"]);
  board.status.set(herdrName(`writer-${second.id}`), "working");
  board.clock.at += 31 * 60_000;
  await board.tick();
  assert.deepEqual([board.run(second.id).phase, board.run(second.id).failure], ["running", undefined], "31 minutes is inside its time: a 30-minute measurement can finish");
  board.clock.at += 30 * 60_000;
  await board.tick();
  assert.match(board.run(second.id).failure ?? "", /^it did not finish within 60 minutes$/);
});

test("A11-302: at most two check runs are unfinished at once, and a check run is not a new-ticket request", async () => {
  const many = Array.from({ length: 5 }, (_, index) => check(`A11-33${index}#1`));
  const board = world(many, { merged: Object.fromEntries(many.map((one) => [one.key, mergedOther(one.key)[one.key]])) });
  await board.sweep();
  assert.equal(board.writers().length, MAX_BOARD_CHECK_RUNS);
  assert.deepEqual(writersViewOf(board.store.get() as Queue).runs, [], "the Runs page lists no new-ticket request for them");
  assert.equal(present(board.store.get().writers, "the list of writer runs on the board").length, 2);
});

const legacy = (id: string, over: Partial<CheckRecord> = {}): CheckRecord => check(id, { runner: "session", owner: "Chairman session", line: `Chairman session: ${id} line.`, evidence: undefined, ...over });

test("A11-302: the checks left on the session runner are given to one planner pass, which rewrites one as a board check and supersedes another", async () => {
  const board = world([legacy("A11-294#1", { line: "Chairman session: no `lost in a restart` crash for a starting run in the run log for a week." }), legacy("A11-225#1"), check("A11-310#1", { runner: "person" }), check("A11-320#1")]);
  await board.sweep();
  const [pass] = board.writers();
  assert.deepEqual([pass.mode, pass.checks], ["migrate", ["A11-294#1", "A11-225#1", "A11-310#1"]], "the session's, and a person's on no item of the list; not the agent's");
  assert.equal(board.checks()["A11-294#1"].migrating?.tries, 1);
  await board.tick();
  const brief = readFileSync(join(board.directoryOf(pass.id), "brief.md"), "utf8");
  assert.match(brief, /# Migrate 3 After-merge checks/);
  assert.ok(brief.includes("`A11-294#1`") && brief.includes("recorded runner: session, owner: Chairman session"));
  assert.ok(brief.includes("run-log <event kind> [<text>]"), "the sources are in the brief");
  const passRun = join(board.directoryOf(pass.id), "writer-run");
  assert.deepEqual(JSON.parse(readFileSync(passRun, "utf8")), { mode: "migrate", tools: [] });
  await board.answers(pass.id, { kind: "migrated", checks: [
    { id: "A11-294#1", runner: "board", observe: "run-log finished \"lost in a restart\"", pass: "absent", window: "7d", evidence: "the run log of every ticket, quoted if a run was lost" },
    { id: "A11-225#1", runner: "superseded", reason: "the laptop is not in use, so its onboarding is not run" },
    { id: "A11-310#1", runner: "person", escalation: "legal", evidence: "the person's choice, recorded on the ticket" },
  ] });
  const checks = board.checks();
  assert.deepEqual([checks["A11-294#1"].runner, checks["A11-294#1"].observe, checks["A11-294#1"].evidence, checks["A11-294#1"].migrated], [
    "board", { spec: { kind: "run-log", event: "finished", match: "lost in a restart", pass: "absent", windowMs: 7 * 24 * HOUR }, from: 10 * HOUR }, "the run log of every ticket, quoted if a run was lost", { from: "session", at: 10 * HOUR },
  ], "a session check is now a board check, its watch beginning now");
  assert.deepEqual([checks["A11-225#1"].state, checks["A11-225#1"].result, checks["A11-225#1"].closedBy], ["superseded", "the laptop is not in use, so its onboarding is not run", "board"], "and another is superseded with its reason");
  assert.deepEqual([checks["A11-310#1"].runner, checks["A11-310#1"].escalation], ["person", "legal"], "a person's check keeps its item");
  assert.equal(board.run(pass.id).phase, "finished");
  await board.sweep();
  assert.equal(board.writers().filter((one) => one.mode === "migrate").length, 1, "the pass runs once: nothing is left to migrate");
});

test("A11-302: a migration pass that does not answer a check, or ends with a bad outcome, is run again, and after the last pass its checks are given to an agent", async () => {
  const board = world([legacy("A11-294#1"), legacy("A11-225#1")]);
  await board.sweep();
  await board.tick();
  const first = board.writers()[0];
  await board.answers(first.id, { kind: "migrated", checks: [{ id: "A11-294#1", runner: "agent", evidence: "do what the line says and quote it" }, { id: "A11-999#1", runner: "agent", evidence: "x" }] });
  assert.deepEqual([board.checks()["A11-294#1"].runner, board.checks()["A11-225#1"].runner], ["agent", "session"], "the answered check moved; a check the pass was not given is not touched");
  assert.equal(board.checks()["A11-999#1"], undefined);
  await board.sweep();
  await board.tick();
  const second = present(board.writers().find((one) => one.mode === "migrate" && one.phase === "running"), "the running migration run of the board");
  assert.deepEqual(second.checks, ["A11-225#1"], "the second pass is for the check the first left");
  await board.answers(second.id, { kind: "migrated", checks: [{ id: "A11-225#1", runner: "board", evidence: "x" }] });
  assert.match(board.run(second.id).failure ?? "", /is the board's and its observe spec is missing/, "a bad entry refuses the whole outcome");
  await board.sweep();
  const given = board.checks()["A11-225#1"];
  assert.deepEqual([given.runner, given.migrated?.from, given.state], ["agent", "session", "open"], "no check is left on a runner that no longer exists");
  assert.equal(board.writers().filter((one) => one.mode === "migrate").length, MAX_RUN_TRIES);
});

test("A11-302: a migration pass is given at most ten checks, and its entries are held to the plan check's rules", async () => {
  const many = Array.from({ length: MIGRATION_BATCH + 3 }, (_, index) => legacy(`A11-4${String(index).padStart(2, "0")}#1`, { listedAt: 1000 + index }));
  const board = world(many);
  await board.sweep();
  assert.deepEqual(board.writers().map((one) => one.checks?.length), [MIGRATION_BATCH, 3]);
  await board.tick();
  const [pass] = board.writers();
  await board.answers(pass.id, { kind: "migrated", checks: [{ id: "A11-400#1", runner: "session", evidence: "x" }] });
  assert.match(board.run(pass.id).failure ?? "", /has the runner "session", which is no runner/, "the pass cannot put a check back on the session");
});

test("A11-302: a finished check run is dismissed from the queue a day after it ended, unless an open check still reads its ending from it", async () => {
  const board = world([check("A11-310#1"), check("A11-311#1")], { merged: { ...mergedOther("A11-310"), ...mergedOther("A11-311") } });
  const [first, second] = await startedRuns(board);
  await board.answers(first.id, { kind: "passed", evidence: "seen" });
  board.clock.at += 23 * HOUR;
  await board.sweep();
  assert.equal(board.writers().length, 2, "kept for a day");
  board.clock.at += 2 * HOUR;
  await board.sweep();
  assert.deepEqual(board.writers().map(({ id }) => id), [second.id], "the finished run is dismissed; the one still running is not");
});

test("A11-302: a verifier run that ended for the board's own reasons (no agent started, an update stopped it, a restart) is no try of its check", async () => {
  const board = world([check("A11-310#1")], { merged: mergedOther("A11-310") });
  const ends = ["stopped for the update to v1 at 10:00: ask again", "the pool restarted while it was running", "herdr did not start"];
  for (const failure of ends) {
    await board.sweep();
    finishQueuedRunWith(board, failure);
  }
  await board.sweep();
  assert.equal(board.checks()["A11-310#1"].state, "open", "three ends of the board's own are no result of the check");
  assert.equal(board.writers().filter((one) => one.mode === "verify").length, ends.length + 1, "each was given a new run");
});

function finishQueuedRunWith(board: ReturnType<typeof world>, failure: string): void {
  const live = present(board.writers().find((one) => one.phase === "queued"), "the queued run on the board");
  board.store.set({ ...board.store.get(), writers: board.writers().map((one) => (one.id === live.id ? { ...one, phase: "finished" as const, finishedAt: 10 * HOUR, failure, ...(!failure.startsWith("herdr") && { workspace: "w9" }) } : one)) });
}

test("A11-302: workers paused hold the board's own check runs back, and a person's new-ticket request is not held", async () => {
  const board = world([check("A11-310#1")], { merged: mergedOther("A11-310") });
  board.store.set({ ...board.store.get(), paused: true });
  await board.sweep();
  await board.tick();
  assert.deepEqual(board.writers().map(({ mode, phase }) => [mode, phase]), [["verify", "queued"]]);
  board.store.set({ ...board.store.get(), paused: false });
  await board.tick();
  assert.equal(board.writers()[0].phase, "running");
});

test("A11-302: the board files follow-ups only for the failures it closed itself, and leaves the last new-ticket place to a person", async () => {
  const board = world([
    check("A11-1#1", { state: "failed", result: "x", closedBy: "board", closedAt: 5 }), check("A11-2#1", { state: "failed", result: "x", closedBy: "agent", closedAt: 5 }),
    check("A11-3#1", { state: "failed", result: "x", closedBy: "session", runner: "session", closedAt: 5 }), check("A11-4#1", { state: "failed", result: "x", closedBy: "person", runner: "person", closedAt: 5 }),
    check("A11-5#1", { state: "failed", result: "x", closedBy: "board", closedAt: 5 }),
  ]);
  await board.sweep();
  assert.deepEqual(board.writers().map((one) => one.request.split("\n", 1)[0]), ["Follow-up to A11-1: its after-merge check failed.", "Follow-up to A11-2: its after-merge check failed."], "two places; the third is a person's");
  assert.deepEqual(Object.values(board.checks()).filter((one) => one.followUp !== undefined).map(({ id }) => id), ["A11-1#1", "A11-2#1"], "the session's and the person's closes are left to the person, who sees them listed");
});

const DAY = 24 * HOUR;
/** The ids of the checks each unfinished check run of `board` holds, in the order the runs were queued. */
const held = (board: ReturnType<typeof world>) => board.writers().filter((run) => run.phase !== "finished").map((run) => run.checks);
/** The verifier run of `checkId` on `board` answers passed, so its place is free at the next sweep. */
async function finishRun(board: ReturnType<typeof world>, checkId: string) {
  const run = present(board.writers().find((one) => one.phase !== "finished" && one.checks?.includes(checkId)), "the unfinished check run of that check");
  await board.answers(run.id, { kind: "passed", evidence: "seen" });
}

test("HEY-25: when a verifier run finishes, the next is for the check listed longest ago, wherever it is in the file", async () => {
  const board = world([check("A11-1#1", { listedAt: 0 }), check("A11-2#1", { listedAt: 1 })]);
  board.clock.at = 10 * DAY;
  await startedRuns(board);
  assert.deepEqual(held(board), [["A11-1#1"], ["A11-2#1"]], "both places are busy");
  const recent = Array.from({ length: 20 }, (_, i) => check(`A11-${100 + i}#1`, { listedAt: 10 * DAY - HOUR + i }));
  const old = [5, 3, 1, 4, 2].map((age) => check(`A11-${200 + age}#1`, { listedAt: 10 * DAY - (1 + age) * DAY }));
  saveChecks(board.path, { checks: { ...board.checks(), ...Object.fromEntries([...recent, ...old].map((one) => [one.id, one])) } });
  await board.sweep();
  await finishRun(board, "A11-1#1");
  await board.sweep();
  assert.deepEqual(held(board), [["A11-2#1"], ["A11-205#1"]]);
});

test("HEY-25: a migration pass does not take a place ahead of an agent check listed before its oldest check, and does ahead of a younger one", async () => {
  const stale = [1, 2].map((n) => check(`A11-${400 + n}#1`, { runner: "session", listedAt: 2500 + n }));
  const agents = [1000, 2000, 3000].map((listedAt) => check(`A11-${listedAt}#1`, { listedAt }));
  const board = world([...stale, ...agents]);
  await startedRuns(board);
  assert.deepEqual(held(board), [["A11-1000#1"], ["A11-2000#1"]], "the two oldest are agent checks");
  await finishRun(board, "A11-1000#1");
  await board.sweep();
  assert.deepEqual(held(board), [["A11-2000#1"], ["A11-401#1", "A11-402#1"]], "then the pass, older than the third");
});

test("HEY-25: an agent check no run holds says why, until a run takes it", async () => {
  const waiting = ["A11-1#1", "A11-2#1", "A11-3#1"].map((id, at) => check(id, { listedAt: at }));
  const board = world([...waiting, check("A11-4#1"), check("A11-5#1", { line: "For a week, nothing fails." }), check("A11-6#1", { line: "For a week, nothing breaks." }),
    check("A11-7#1", { needs: { capability: "chairman-mac", why: "no Mac here" } }), check("A11-8#1", { runner: "board" })],
  { merged: { "A11-4": [{ kind: "merged", url: "https://github.com/a11ign/control/pull/4", at: 10 * HOUR }], "A11-6": [{ kind: "merged", url: "https://github.com/a11ign/control/pull/6", at: 10 * HOUR }] } });
  await board.sweep();
  const reasons = () => Object.fromEntries(Object.values(board.checks()).map((one) => [one.id, one.waitingFor ?? null]));
  assert.deepEqual(reasons(), {
    "A11-1#1": null, "A11-2#1": null, "A11-3#1": "run", "A11-4#1": "release", "A11-5#1": null, "A11-6#1": "release", "A11-7#1": null, "A11-8#1": null,
  }, "a run holds the first two; the fifth shows its due date and the seventh what it needs");
  assert.ok(board.checks()["A11-5#1"].dueAt !== undefined);
  assert.equal(ticketChecks(loadChecks(board.path), "A11-3")[0].waitingFor, "run");
  await board.tick();
  await finishRun(board, "A11-1#1");
  await board.sweep();
  assert.equal(board.checks()["A11-3#1"].waitingFor, undefined, "a run holds it now");
  assert.equal("waitingFor" in board.checks()["A11-3#1"], false);
});

test("HEY-25: checks listed together are run in the order their run listed them, the second before the tenth", async () => {
  const board = world(Array.from({ length: 11 }, (_, at) => check(`A11-1#${at + 1}`)));
  await board.sweep();
  assert.deepEqual(held(board), [["A11-1#1"], ["A11-1#2"]]);
});
