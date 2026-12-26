// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the code host is the fake in memory, and the state is a temporary directory; nothing is spawned and no network is reached
import { markBoardStopping, takingStopBack } from "../pool/board-stop.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { captureStderr } from "../pool/fixtures/run-setup-fixture.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { attentionItems } from "../../mcp/needs-attention.ts";
import type { WorkflowRunBrief } from "../../plugins/contracts/code-host.ts";
import type { WorkflowStanding } from "../../plugins/contracts/code-host.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { SOURCES } from "../board-signals/sweep.ts";
import { loadSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { UNREAD_LINE } from "../release-runs/sweep.ts";
import { loadScheduledRuns, scheduledRunsPath } from "./state.ts";
import { scheduledFixRequests } from "./fix-request.ts";
import { ACT, CHECK_EVERY_MS, READ_EVERY_MS, syncScheduledRuns } from "./sweep.ts";

const NOW = Date.parse("2026-12-23T00:00:00.000Z");
const REPOSITORY = "hey-proxie/atomaut";
const OTHER = "hey-proxie/plugin";
const TREE = ".github/workflows/project-tree-tests.yml";
const CI = ".github/workflows/ci.yml";
const LINE = "Error: the tree test failed";
const LOG = ["##[group]Run tests", "pnpm test", "##[endgroup]", LINE, "##[error]Process completed with exit code 1."].join("\n");
const address = (runId: number): string => `https://github.com/${REPOSITORY}/actions/runs/${runId}`;
const JOB = `${address(11)}/job/1`;

const failedStanding = (runId: number): WorkflowStanding => ({ kind: "failed", runId, runUrl: address(runId), since: NOW, streak: 1, jobs: [{ name: "tests", step: "Test", detailsUrl: JOB }] });
const FAILING = [run(CI, 12, "success"), run(TREE, 11, "failure")];

const reasons = (board: ReturnType<typeof boardOver>): string[] => loadSignals(board.dir).map(({ reason }) => reason);

/** A board over a fake code host, on a clock a test moves. It serves `repositories`, whose workflow files declare a schedule, and the tree tests stand failed. */
function boardOver(repositories: readonly string[] = [REPOSITORY]) {
  const host = createFakeCodeHost();
  host.checksAndClaims.logs.set(JOB, LOG);
  const directory = temporaryDirectory("scheduled-runs-");
  const clock = { ms: NOW };
  const reads = { repositories: async () => repositories };
  const context = () => ({ codeHost: host, settings: { stateDir: directory }, now: () => clock.ms }) as unknown as PoolContext;
  const context_ = context();
  const stands = (standing: WorkflowStanding | null): void => {
    host.workflowStandings.standings.set(REPOSITORY, new Map([["project-tree-tests.yml", standing]]));
  };
  const declares = (text: string | null): void => {
    host.readRepoPath = async (repository, path) => (text === null
      ? { kind: "missing", repository, path, ref: null }
      : { kind: "file", repository, path, ref: null, sha: "a", size: text.length, text });
  };
  stands(failedStanding(11));
  declares("on:\n  schedule:\n    - cron: '0 * * * *'\n");
  const listed = (runs: readonly WorkflowRunBrief[]) => host.workflowRuns.runs.set(REPOSITORY, runs);
  const sweep = async (runs: readonly WorkflowRunBrief[]): Promise<void> => {
    listed(runs);
    await syncScheduledRuns(context_, reads);
    clock.ms += CHECK_EVERY_MS;
  };
  const items = () => attentionItems({ asks: [], queue: { entries: [] }, health: null, signals: loadSignals(directory) } as unknown as Parameters<typeof attentionItems>[0], clock.ms);
  const keys = () => scheduledFixRequests(loadScheduledRuns(scheduledRunsPath(directory))).map(({ key }) => key);
  return { host, dir: directory, clock, ctx: context_, context, reads, stands, declares, listed, sweep, items, keys };
}

test("HEY-342: a failed scheduled run of a second workflow makes one item, the same run read again makes none more, and a later pass clears it", async () => {
  const board = boardOver();
  await board.sweep(FAILING);
  const reason = `${REPOSITORY} project tree tests (${TREE}) has been red on its schedule since ${new Date(run(TREE, 11, "failure").createdAt).toISOString()}: ${LINE} (${address(11)})`;
  assert.deepEqual(board.items().map((item) => [item.kind, item.lane, item.reason, item.act]), [["scheduled-run-failed", "watching", reason, ACT]]);
  await board.sweep(FAILING);
  assert.equal(board.items().length, 1);
  assert.deepEqual(board.keys(), [`scheduled-red:${REPOSITORY}:${TREE}:11`]);
  await board.sweep([run(TREE, 13, "success"), ...FAILING]);
  assert.deepEqual([board.items(), board.keys()], [[], []]);
});

test("HEY-342: a later failure in the same red spell keeps its request's key, and a failure after a pass opens a new one", async () => {
  const board = boardOver();
  await board.sweep(FAILING);
  board.stands(failedStanding(14));
  await board.sweep([run(TREE, 14, "timed_out")]);
  assert.deepEqual(board.keys(), [`scheduled-red:${REPOSITORY}:${TREE}:11`]);
  assert.ok(reasons(board)[0]?.includes(address(14)));
  await board.sweep([run(TREE, 15, "success")]);
  board.stands(failedStanding(16));
  await board.sweep([run(TREE, 16, "failure")]);
  assert.deepEqual(board.keys(), [`scheduled-red:${REPOSITORY}:${TREE}:16`]);
});

test("HEY-342: a pass of a run no schedule started clears the item, which the failed scheduled run does not bring back", async () => {
  const board = boardOver();
  await board.sweep(FAILING);
  board.stands({ kind: "green", runId: 20 });
  await board.sweep(FAILING);
  assert.deepEqual(board.items(), []);
  board.stands(failedStanding(11));
  await board.sweep(FAILING);
  assert.deepEqual(board.items(), []);
  board.stands(failedStanding(21));
  await board.sweep([run(TREE, 21, "failure")]);
  assert.deepEqual(board.keys(), [`scheduled-red:${REPOSITORY}:${TREE}:21`]);
});

test("HEY-342: a skipped, cancelled or running newest run neither reports nor clears", async () => {
  for (const conclusion of ["skipped", "cancelled", null]) assert.deepEqual(await itemsAfter(conclusion), [0, 1], String(conclusion));
});

/** How many items a newest run ended with `conclusion` leaves: of a workflow not known to be red, and of a red one. */
async function itemsAfter(conclusion: string | null): Promise<number[]> {
  const fresh = boardOver();
  await fresh.sweep([run(TREE, 13, conclusion)]);
  const red = boardOver();
  await red.sweep(FAILING);
  await red.sweep([run(TREE, 13, conclusion), ...FAILING]);
  return [fresh.items().length, red.items().length];
}

test("HEY-342: a success older than the failed run, listed while that run is being re-run, clears nothing", async () => {
  const board = boardOver();
  await board.sweep(FAILING);
  await board.sweep([run(TREE, 11, null), run(TREE, 9, "success")]);
  assert.equal(board.items().length, 1);
});

test("HEY-342: a listing that fails, a rejected one, and a standing that cannot be read keep the item", async () => {
  const board = boardOver();
  await board.sweep(FAILING);
  const held = loadSignals(board.dir);
  board.host.workflowRuns.runs.delete(REPOSITORY);
  const said = await captureStderr(() => syncScheduledRuns(board.ctx, board.reads));
  assert.deepEqual([loadSignals(board.dir), said], [held, [`ticket:serve: scheduled runs: the scheduled runs of ${REPOSITORY} could not be listed, so what was found of it stands until the next read level=info\n`]]);
  board.host.recentWorkflowRuns = () => Promise.reject(new Error("gh: HTTP 502"));
  board.clock.ms += READ_EVERY_MS;
  await syncScheduledRuns(board.ctx, board.reads);
  assert.deepEqual(loadSignals(board.dir), held);
  const other = boardOver();
  await other.sweep(FAILING);
  other.stands(null);
  await other.sweep(FAILING);
  assert.deepEqual(loadSignals(other.dir), held);
});

test("HEY-342: a standing with no run that says clears nothing", async () => {
  const board = boardOver();
  await board.sweep(FAILING);
  board.stands({ kind: "none" });
  await board.sweep([]);
  assert.equal(board.items().length, 1);
});

test("HEY-342: a pass between two listings ends the red spell, so the next failure asks for a new fix ticket", async () => {
  const board = boardOver();
  await board.sweep(FAILING);
  board.stands(failedStanding(15));
  await board.sweep([run(TREE, 15, "failure"), run(TREE, 13, "success"), ...FAILING]);
  assert.deepEqual(board.keys(), [`scheduled-red:${REPOSITORY}:${TREE}:15`]);
});

test("HEY-342: error lines already read stay while a later read of them fails", async () => {
  const board = boardOver();
  await board.sweep(FAILING);
  const held = loadSignals(board.dir);
  board.host.checksAndClaims.logs.delete(JOB);
  await board.sweep(FAILING);
  assert.deepEqual(loadSignals(board.dir), held);
  board.stands(null);
  await board.sweep([run(TREE, 14, "failure"), ...FAILING]);
  assert.deepEqual(loadSignals(board.dir), held);
});

test("HEY-342: with no repository served any more, its item is dropped", async () => {
  const served = [REPOSITORY];
  const board = boardOver(served);
  await board.sweep(FAILING);
  served.length = 0;
  await board.sweep(FAILING);
  assert.deepEqual([board.items(), board.keys()], [[], []]);
});

test("HEY-342: a red workflow missing from the listing stays red", async () => {
  const board = boardOver();
  await board.sweep(FAILING);
  await board.sweep([run(CI, 12, "success")]);
  assert.equal(board.items().length, 1);
});

test("HEY-342: a workflow whose file is gone or no longer scheduled is dropped, and one that cannot be read is kept", async () => {
  assert.deepEqual([await itemsOnceDeclaring(null), await itemsOnceDeclaring("on: push\n"), await itemsOnceDeclaring(": [")], [0, 0, 1]);
});

/** How many items a red workflow has once its file reads as `text`, or is gone for null. */
async function itemsOnceDeclaring(text: string | null): Promise<number> {
  const board = boardOver();
  await board.sweep(FAILING);
  board.declares(text);
  await board.sweep([]);
  return board.items().length;
}

test("HEY-342: without a log, or a host that reads no standing, the item says the line could not be read, and a scheduled pass clears it", async () => {
  const board = boardOver();
  board.host.readWorkflowStanding = undefined;
  await board.sweep(FAILING);
  assert.ok(reasons(board)[0]?.includes(`${UNREAD_LINE} (${address(11)})`));
  await board.sweep([run(TREE, 13, "success")]);
  assert.deepEqual(board.items(), []);
});

test("HEY-342: each repository's scheduled runs are listed once an hour, across a restart, and nothing green is read further", async () => {
  const board = boardOver([REPOSITORY, OTHER]);
  board.listed([run(CI, 12, "success")]);
  board.host.workflowRuns.runs.set(OTHER, []);
  const calls = () => board.host.calls.filter((call) => /recentWorkflowRuns|readWorkflowStanding/.test(call));
  await syncScheduledRuns(board.ctx, board.reads);
  board.clock.ms += READ_EVERY_MS - 1;
  await syncScheduledRuns(board.ctx, board.reads);
  await syncScheduledRuns(board.context(), board.reads);
  const once = [`recentWorkflowRuns ${REPOSITORY}`, `recentWorkflowRuns ${OTHER}`];
  assert.deepEqual(calls(), once);
  assert.deepEqual(board.host.workflowRuns.asked.map(({ event }) => event), ["schedule", "schedule"]);
  board.clock.ms += 1;
  await syncScheduledRuns(board.ctx, board.reads);
  assert.deepEqual(calls(), [...once, ...once]);
});

test("HEY-342: the board's sweep runs the scheduled-runs source before the stalls", () => {
  const names = SOURCES.map(({ name }) => name);
  assert.ok(names.includes("scheduled runs") && names.indexOf("scheduled runs") < names.indexOf("stalls"));
});

/** One scheduled run of `workflow`, numbered `runId`, ended with `conclusion`, created `runId` minutes after the start of the day before `NOW`. */
function run(workflow: string, runId: number, conclusion: string | null): WorkflowRunBrief {
  return { workflow, name: workflow === TREE ? "project tree tests" : "ci", runId, url: address(runId), event: "schedule", conclusion, createdAt: NOW - 86_400_000 + runId * 60_000 };
}

test("HEY-410: a scheduled-runs listing the board's stop cut off says nothing, keeps the record and asks of no further repository", async () => {
  const board = boardOver([REPOSITORY, OTHER]);
  board.host.workflowRuns.runs.set(OTHER, FAILING);
  await board.sweep(FAILING);
  const record = loadScheduledRuns(scheduledRunsPath(board.dir));
  const listed = loadSignals(board.dir);
  const asked: string[] = [];
  board.host.recentWorkflowRuns = async (repository) => {
    asked.push(repository);
    markBoardStopping();
    return null;
  };
  const said = await captureStderr(() => takingStopBack(() => syncScheduledRuns(board.ctx, board.reads)));
  assert.deepEqual([said, asked, loadScheduledRuns(scheduledRunsPath(board.dir)), loadSignals(board.dir)], [[], [REPOSITORY], record, listed]);
});
