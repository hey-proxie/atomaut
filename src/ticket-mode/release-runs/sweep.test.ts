// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the code host is the fake in memory, and the state is a temporary directory; nothing is spawned and no network is reached
import { markBoardStopping, takingStopBack } from "../pool/board-stop.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { captureStderr } from "../pool/fixtures/run-setup-fixture.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { attentionItems } from "../../mcp/needs-attention.ts";
import type { WorkflowStanding } from "../../plugins/contracts/code-host.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { SOURCES } from "../board-signals/sweep.ts";
import { loadSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { ACT, READ_EVERY_MS, syncReleaseRuns, UNREAD_LINE } from "./sweep.ts";
import type { ReasonOptions } from "./sweep.types.ts";

const NOW = Date.parse("2026-12-23T00:00:00.000Z");
const REPOSITORY = "hey-proxie/atomaut";
const RUN = `https://github.com/${REPOSITORY}/actions/runs/7`;
const JOB = `${RUN}/job/8`;
const LINE = "Error: Found changeset hey-294-guide-and-brief for package agent-org which is not in the workspace";
const LOG = ["##[group]Run changeset version", "changeset version", "##[endgroup]", LINE, "##[error]Process completed with exit code 1."].join("\n");
const FAILED: WorkflowStanding = { kind: "failed", runId: 7, runUrl: RUN, since: NOW - 60_000, streak: 2, jobs: [{ name: "release / version", step: "Version", detailsUrl: JOB }] };
const GREEN: WorkflowStanding = { kind: "green", runId: 9 };

test("HEY-303: a failed release is one release-failed item with the first error line, and a later green release clears it", async () => {
  const board = boardOver();
  await board.sweep(FAILED);
  const reason = `${REPOSITORY} has not released since 2026-12-22T23:59:00.000Z: 2 release run(s) failed, the newest in release / version: ${LINE} (${RUN})`;
  assert.deepEqual(board.items().map((item) => [item.kind, item.lane, item.reason, item.act, item.since]), [["release-failed", "watching", reason, ACT, NOW - 60_000]]);
  await board.sweep(GREEN);
  assert.deepEqual(board.items(), []);
});

test("HEY-303: a standing that could not be read keeps the item as it was, and says so", async () => {
  const board = boardOver();
  await board.sweep(FAILED);
  const listed = loadSignals(board.dir);
  const said = await captureStderr(() => board.sweep(null));
  assert.deepEqual(loadSignals(board.dir), listed);
  assert.deepEqual(said, [`ticket:serve: release runs: the release runs of ${REPOSITORY} could not be read, or one is being re-run, so what was found of it stands until the next read level=info\n`]);
  board.host.readWorkflowStanding = () => Promise.reject(new Error("gh: HTTP 502"));
  board.clock.ms += READ_EVERY_MS;
  await syncReleaseRuns(board.ctx, board.reads);
  assert.deepEqual(loadSignals(board.dir), listed);
});

test("HEY-303: a failed release is listed when its log cannot be read, has no error line, or names no failed job", async () => {
  const unread = `release / version: ${UNREAD_LINE} (${RUN})`;
  const noLog = await reasonWith({ log: null });
  assert.ok(noLog.includes(unread), "no log");
  const noErrorLine = await reasonWith({ log: "nothing marked" });
  assert.ok(noErrorLine.includes(unread), "no error line");
  const rejectedRead = await reasonWith({ log: new Error("gh: HTTP 502") });
  assert.ok(rejectedRead.includes(unread), "a rejected read");
  const noFailedJob = await reasonWith({ log: LOG, standing: { ...FAILED, jobs: [] } });
  assert.ok(noFailedJob.includes(`in no job it lists: ${UNREAD_LINE}`), "no failed job");
});

/** The reason listed for a failed release, `standing`, when the read of its job's log answers `log`: its text, none, or a rejection. */
async function reasonWith({ log, standing = FAILED }: ReasonOptions): Promise<string> {
  const board = boardOver();
  Object.assign(board.host, { readCheckLog: () => (Error.isError(log) ? Promise.reject(log) : Promise.resolve(log)) });
  await board.sweep(standing);
  return loadSignals(board.dir)[0]?.reason ?? "";
}

/** A board over a fake code host serving one repository, on a clock a test moves past the read's interval at each sweep. */
function boardOver() {
  const host = createFakeCodeHost();
  host.checksAndClaims.logs.set(JOB, LOG);
  const directory = temporaryDirectory("release-runs-");
  const clock = { ms: NOW };
  const context = { codeHost: host, settings: { stateDir: directory }, now: () => clock.ms } as unknown as PoolContext;
  const reads = { repositories: async () => [REPOSITORY] };
  const stands = (standing: WorkflowStanding | null): void => {
    host.workflowStandings.standings.set(REPOSITORY, new Map([["release.yml", standing]]));
  };
  const sweep = async (standing: WorkflowStanding | null): Promise<void> => {
    stands(standing);
    await syncReleaseRuns(context, reads);
    clock.ms += READ_EVERY_MS;
  };
  const items = () => attentionItems({ asks: [], queue: { entries: [] }, health: null, signals: loadSignals(directory) } as unknown as Parameters<typeof attentionItems>[0], clock.ms);
  return { host, dir: directory, clock, ctx: context, reads, stands, sweep, items };
}

test("HEY-303: a repository with no release workflow gives no item", async () => {
  const board = boardOver();
  await board.sweep({ kind: "none" });
  assert.deepEqual(loadSignals(board.dir), []);
});

test("HEY-303: a host without the read is asked nothing and gives no item", async () => {
  const board = boardOver();
  board.host.readWorkflowStanding = undefined;
  const said = await captureStderr(() => board.sweep(FAILED));
  assert.deepEqual(loadSignals(board.dir), []);
  assert.deepEqual(said, []);
});

test("HEY-303: the release runs are read once in each interval", async () => {
  const board = boardOver();
  board.stands(FAILED);
  await syncReleaseRuns(board.ctx, board.reads);
  board.stands(GREEN);
  board.clock.ms += READ_EVERY_MS - 1;
  await syncReleaseRuns(board.ctx, board.reads);
  assert.equal(loadSignals(board.dir).length, 1);
});

test("HEY-303: the board's sweep runs the release-runs source before the stalls", () => {
  const names = SOURCES.map(({ name }) => name);
  assert.equal(names.indexOf("release runs"), names.indexOf("stalls") - 1);
});

test("HEY-410: a release-run read the board's stop cut off says nothing, keeps every signal and asks of no further repository", async () => {
  const board = boardOver();
  const other = "hey-proxie/plugin";
  const reads = { ...board.reads, repositories: async () => [REPOSITORY, other] };
  board.stands(FAILED);
  board.host.workflowStandings.standings.set(other, new Map([["release.yml", FAILED]]));
  await syncReleaseRuns(board.ctx, reads);
  const listed = loadSignals(board.dir);
  assert.equal(listed.length, 2);
  board.clock.ms += READ_EVERY_MS;
  const asked: string[] = [];
  board.host.readWorkflowStanding = async (repository) => {
    asked.push(repository);
    markBoardStopping();
    return null;
  };
  const said = await captureStderr(() => takingStopBack(() => syncReleaseRuns(board.ctx, reads)));
  assert.deepEqual([said, asked, loadSignals(board.dir)], [[], [REPOSITORY], listed]);
});
