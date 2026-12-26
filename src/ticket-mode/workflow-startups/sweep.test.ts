// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the code host is the fake in memory, and the state is a temporary directory; nothing is spawned and no network is reached
import { markBoardStopping, takingStopBack } from "../pool/board-stop.ts";
import { test } from "node:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { boardSignalItems } from "../../mcp/attention/board-signal-items.ts";
import type { WorkflowRunBrief } from "../../plugins/contracts/code-host.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { repositoryPathKey } from "../../plugins/fakes/repository/code-host-repository-path.ts";
import { boardSignalsPath, loadSignals, setSignals } from "../board-signals/store.ts";
import { ACT, cloneRepositories, NO_ERROR_TEXT, READ_EVERY_MS, RUNS_READ, syncWorkflowStartups } from "./sweep.ts";
import { workflowStartupsPath } from "./state.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { RepositoryList } from "./sweep.types.ts";
import assert from "node:assert/strict";
import { captureStderr } from "../pool/fixtures/run-setup-fixture.test.support.ts";

const NOW = Date.parse("2026-12-05T12:00:00.000Z");
const AGENT_ORG = "a11ign/agent-org";
const TOOLCHAIN = "a11ign/toolchain";
const WORKFLOW = ".github/workflows/dependabot-auto.yml";

/** Run `runId` of dependabot-auto on `pull_request_target`, created `minutes` before NOW, ended `conclusion`. */
const run = (runId: number, minutes: number, conclusion: string | null): WorkflowRunBrief => ({
  workflow: WORKFLOW, name: "dependabot-auto", runId, url: `https://github.com/a11ign/agent-org/actions/runs/${runId}`, event: "pull_request_target", conclusion, createdAt: NOW - minutes * 60 * 1000,
});
const THREE_FAILED = [run(3, 10, "startup_failure"), run(2, 20, "startup_failure"), run(1, 30, "startup_failure")];

/** The workflow file as the default branch holds it, declaring `events`. */
const workflowText = (...events: string[]): string => `name: dependabot-auto\non:\n${events.map((event) => `  ${event}:\n`).join("")}jobs: {}\n`;

/** What the default branch answers for `WORKFLOW` when it could not be read as a workflow: a null answer, a rejection, a throw, a binary file, a directory, a file too large, and text that does not parse. */
const UNREADABLE = [
  null, "reject", "throw",
  { repository: AGENT_ORG, path: WORKFLOW, ref: null, kind: "binary", sha: "b".repeat(40), size: 9 },
  { repository: AGENT_ORG, path: WORKFLOW, ref: null, kind: "directory", entries: [] },
  { repository: AGENT_ORG, path: WORKFLOW, ref: null, kind: "too-large", sha: "c".repeat(40), size: 99 },
  { repository: AGENT_ORG, path: WORKFLOW, ref: null, kind: "file", sha: "d".repeat(40), size: 12, text: "on: [unclosed\n" },
] as const;

/** Assert that a three-run stuck workflow whose file answers `answer` is still reported, and nothing is said. */
async function assertKept(answer: (typeof UNREADABLE)[number]): Promise<void> {
  const board = await sweptWithUnreadable(answer);
  assert.match(loadSignals(board.dir)[0]?.reason ?? "", /the last 3 runs ended startup_failure/, JSON.stringify(answer));
  assert.deepEqual(board.said, [], JSON.stringify(answer));
}

/** A board whose three-run stuck workflow has `answer` for its file, after one sweep. */
async function sweptWithUnreadable(answer: (typeof UNREADABLE)[number]) {
  const board = boardOver();
  board.host.workflowRuns.runs.set(AGENT_ORG, THREE_FAILED);
  if (answer === "reject") board.host.readRepoPath = () => Promise.reject(new Error("gh: HTTP 502"));
  else if (answer === "throw") board.host.readRepoPath = () => { throw new Error("gh: spawn failed"); };
  else board.host.repoPaths.answers.set(repositoryPathKey(AGENT_ORG, WORKFLOW), answer);
  await board.sweep();
  return board;
}

/** A board over a fake code host serving `repositories`, each holding a workflow that still declares its stuck event, with its state in a fresh directory, on a clock a test moves; every line the sweep says is kept. */
function boardOver(repositories: readonly string[] | (RepositoryList) = [AGENT_ORG]) {
  const host = createFakeCodeHost();
  for (const repository of [AGENT_ORG, TOOLCHAIN]) holdFile(host, repository, workflowText("pull_request_target", "workflow_run"));
  const directory = temporaryDirectory("workflow-startups-");
  const clock = { ms: NOW };
  const said: string[] = [];
  const context = { codeHost: host, settings: { stateDir: directory }, now: () => clock.ms } as unknown as PoolContext;
  const reads = { repositories: typeof repositories === "function" ? repositories : async () => repositories, say: (line: string) => { said.push(line); } };
  return { host, dir: directory, clock, said, ctx: context, sweep: () => syncWorkflowStartups(context, reads) };
}

/** Seed `host` with `text` as the default branch's `WORKFLOW` of `repository`. */
function holdFile(host: ReturnType<typeof createFakeCodeHost>, repository: string, text: string): void {
  host.repoPaths.answers.set(repositoryPathKey(repository, WORKFLOW), { repository, path: WORKFLOW, ref: null, kind: "file", sha: "a".repeat(40), size: Buffer.byteLength(text), text });
}

test("A11-534: three startup_failure runs served for atomaut are one workflow-not-starting signal in board-signals.json, and needs_attention lists it", async () => {
  const board = boardOver();
  board.host.workflowRuns.runs.set(AGENT_ORG, THREE_FAILED);
  await board.sweep();
  const signals = loadSignals(board.dir);
  assert.deepEqual(signals, [{
    kind: "workflow-not-starting", key: null, since: NOW - 30 * 60 * 1000, act: ACT, target: `${AGENT_ORG}:${WORKFLOW}`,
    reason: `a11ign/agent-org dependabot-auto (${WORKFLOW}, on pull_request_target): the last 3 runs ended startup_failure, from https://github.com/a11ign/agent-org/actions/runs/1: ${NO_ERROR_TEXT}`,
  }]);
  assert.deepEqual(boardSignalItems(signals).map(({ kind, reason }) => [kind, reason]), [["workflow-not-starting", signals[0].reason]]);
  assert.deepEqual(board.host.workflowRuns.asked, [{ repository: AGENT_ORG, limit: RUNS_READ }]);
});

test("A11-534: with one success among the newest three, the sweep writes no signal, and one written before is cleared", async () => {
  const board = boardOver();
  board.host.workflowRuns.runs.set(AGENT_ORG, THREE_FAILED);
  await board.sweep();
  board.host.workflowRuns.runs.set(AGENT_ORG, [run(4, 5, "success"), ...THREE_FAILED.slice(0, 2)]);
  board.clock.ms += READ_EVERY_MS;
  await board.sweep();
  assert.deepEqual(loadSignals(board.dir), []);
});

test("A11-534: the runs are read once every 10 minutes, not at every refresh", async () => {
  const board = boardOver();
  board.host.workflowRuns.runs.set(AGENT_ORG, []);
  await board.sweep();
  board.clock.ms += READ_EVERY_MS - 1;
  await board.sweep();
  assert.equal(board.host.workflowRuns.asked.length, 1);
  board.clock.ms += 1;
  await board.sweep();
  assert.equal(board.host.workflowRuns.asked.length, 2);
});

test("A11-534: a repository whose runs could not be read keeps its signal and the log says so, while another repository's is written from its read", async () => {
  const board = boardOver([AGENT_ORG, TOOLCHAIN]);
  board.host.workflowRuns.runs.set(AGENT_ORG, THREE_FAILED);
  board.host.workflowRuns.runs.set(TOOLCHAIN, THREE_FAILED.map((each) => ({ ...each, url: each.url.replace("agent-org", "toolchain") })));
  await board.sweep();
  assert.equal(loadSignals(board.dir).length, 2);
  board.host.workflowRuns.runs.delete(AGENT_ORG);
  board.host.workflowRuns.runs.set(TOOLCHAIN, [{ ...run(4, 5, "success"), url: "https://github.com/a11ign/toolchain/actions/runs/4" }]);
  board.clock.ms += READ_EVERY_MS;
  const said = await captureStderr(board.sweep);
  assert.deepEqual(loadSignals(board.dir).map(({ reason }) => reason.split(" ", 1)[0]), [AGENT_ORG]);
  assert.deepEqual(said, ["ticket:serve: workflow startups: the workflow runs of a11ign/agent-org could not be read, so what was found of it stands until the next read level=info\n"]);
});

test("A11-534: a read that rejects is read as could not ask, and another source's signals are left as they were", async () => {
  const board = boardOver();
  const full: BoardSignal = { kind: "tracker-full", key: null, reason: "the tracker holds 248 of its 250 issues", since: 1, act: "archive closed issues" };
  setSignals(board.dir, "tracker-upkeep", [full]);
  board.host.recentWorkflowRuns = () => Promise.reject(new Error("gh: HTTP 502"));
  const said = await captureStderr(board.sweep);
  assert.deepEqual(loadSignals(board.dir), [full]);
  assert.equal(said.length, 1);
});

test("A11-534: a code host without the read is not asked, and no signal file is written", async () => {
  const board = boardOver();
  board.host.recentWorkflowRuns = undefined;
  await board.sweep();
  assert.equal(existsSync(boardSignalsPath(board.dir)), false);
});

test("A11-534: a stuck trigger whose failures have left the newest runs read keeps its signal until a run on it starts", async () => {
  const board = boardOver();
  board.host.workflowRuns.runs.set(AGENT_ORG, THREE_FAILED);
  await board.sweep();
  const busy = Array.from({ length: RUNS_READ }, (_, i) => ({ ...run(100 + i, 5, "success"), workflow: ".github/workflows/ci.yml", name: "ci", event: "push" }));
  board.host.workflowRuns.runs.set(AGENT_ORG, busy);
  board.clock.ms += READ_EVERY_MS;
  await board.sweep();
  assert.match(loadSignals(board.dir)[0]?.reason ?? "", /the last 3 runs ended startup_failure, from https:\/\/github\.com\/a11ign\/agent-org\/actions\/runs\/1:/);
  board.host.workflowRuns.runs.set(AGENT_ORG, [run(9, 1, "success"), ...busy.slice(1)]);
  board.clock.ms += READ_EVERY_MS;
  await board.sweep();
  assert.deepEqual(loadSignals(board.dir), [], "a run on it that started clears it");
});

test("A11-534: a read that fails as a whole is tried again at the next refresh, not 10 minutes later", async () => {
  let listed = 0;
  const board = boardOver(async () => { listed += 1; if (listed === 1) throw new Error("git could not be read"); return [AGENT_ORG]; });
  board.host.workflowRuns.runs.set(AGENT_ORG, THREE_FAILED);
  await assert.rejects(board.sweep(), /git could not be read/);
  await board.sweep();
  assert.equal(loadSignals(board.dir).length, 1);
});

test("A11-534: a record that cannot be read rejects, rather than forget a stuck workflow", async () => {
  const board = boardOver();
  board.host.workflowRuns.runs.set(AGENT_ORG, []);
  writeFileSync(workflowStartupsPath(board.dir), "{ not json");
  await assert.rejects(board.sweep());
});

test("A11-534: a board with no reviewer gate serves the repositories its clones' origins name, each once, and leaves out a clone with none", () => {
  const host = createFakeCodeHost();
  const origins: Record<string, string> = { "/r/agent-org": "https://github.com/a11ign/agent-org.git", "/r/github": "git@github.com:a11ign/.github.git", "/r/copy": "https://github.com/a11ign/agent-org" };
  const clones = { "agent-org": "/r/agent-org", github: "/r/github", copy: "/r/copy", gone: "/r/gone" };
  assert.deepEqual(cloneRepositories(clones, (path) => origins[path], host), [AGENT_ORG, "a11ign/.github"]);
});

/** a11ign's shape on 2026-12-15: 33 `pull_request_target` runs of dependabot-auto that all ended `startup_failure`, newest first, beside `workflow_run` runs of the same file that started. */
function a11ignRuns(): WorkflowRunBrief[] {
  const failed = Array.from({ length: 33 }, (_, i) => run(200 + i, 10 + i, "startup_failure"));
  const started = Array.from({ length: 5 }, (_, i) => ({ ...run(300 + i, 5 + i, i % 2 === 0 ? "skipped" : "success"), event: "workflow_run" }));
  return [...started, ...failed];
}

/** The file `@hey-proxie/toolchain` 0.16.0 generates for dependabot-auto: on `workflow_run` only. */
const REGENERATED = "name: dependabot-auto\non:\n  workflow_run:\n    workflows: [ci]\n    types: [completed]\njobs: {}\n";

test("A11-605: a11ign as it is today keeps its signal: the file on the default branch still declares pull_request_target", async () => {
  const board = boardOver();
  board.host.workflowRuns.runs.set(AGENT_ORG, a11ignRuns());
  await board.sweep();
  assert.match(loadSignals(board.dir)[0]?.reason ?? "", /dependabot-auto \(\.github\/workflows\/dependabot-auto\.yml, on pull_request_target\): the last 33 runs ended startup_failure/);
  assert.deepEqual(board.host.repoPaths.asked, [{ repository: AGENT_ORG, path: WORKFLOW, ref: undefined }], "read once, at the default branch");
  assert.deepEqual(board.said, []);
});

test("A11-605: a11ign after its workflow is regenerated: the signal and its record entry are gone after one read, and a second read with no pull_request_target runs does not bring it back", async () => {
  const board = boardOver();
  board.host.workflowRuns.runs.set(AGENT_ORG, a11ignRuns());
  await board.sweep();
  assert.equal(loadSignals(board.dir).length, 1);
  holdFile(board.host, AGENT_ORG, REGENERATED);
  board.clock.ms += READ_EVERY_MS;
  await board.sweep();
  assert.deepEqual(loadSignals(board.dir), [], "the failures are still among the newest runs, and the file no longer declares the event");
  const recorded = readFileSync(workflowStartupsPath(board.dir), "utf8");
  assert.deepEqual(JSON.parse(recorded), { [AGENT_ORG]: [] });
  assert.deepEqual(board.said, [`workflow startups: ${AGENT_ORG} ${WORKFLOW} no longer declares pull_request_target on its default branch, so it is no longer reported`]);
  board.host.workflowRuns.runs.set(AGENT_ORG, a11ignRuns().filter(({ event }) => event !== "pull_request_target"));
  board.clock.ms += READ_EVERY_MS;
  await board.sweep();
  assert.deepEqual(loadSignals(board.dir), []);
  assert.equal(board.said.length, 1, "said once, when the signal went");
});

test("A11-605: a workflow whose file is gone from the default branch is no longer reported, and the log says it is gone", async () => {
  const board = boardOver();
  board.host.workflowRuns.runs.set(AGENT_ORG, THREE_FAILED);
  await board.sweep();
  assert.equal(loadSignals(board.dir).length, 1);
  board.host.repoPaths.answers.set(repositoryPathKey(AGENT_ORG, WORKFLOW), { repository: AGENT_ORG, path: WORKFLOW, ref: null, kind: "missing" });
  board.clock.ms += READ_EVERY_MS;
  await board.sweep();
  assert.deepEqual(loadSignals(board.dir), []);
  assert.deepEqual(board.said, [`workflow startups: ${AGENT_ORG} ${WORKFLOW} is gone from its default branch, so it is no longer reported`]);
});

test("A11-605: a file that could not be read keeps the signal: a null answer, a rejection, a throw, a binary file, a directory, a file too large, and text that does not parse", async () => {
  for (const answer of UNREADABLE) await assertKept(answer);
});

test("A11-605: a code host with no readRepoPath keeps every stuck trigger, as before", async () => {
  const board = boardOver();
  board.host.workflowRuns.runs.set(AGENT_ORG, THREE_FAILED);
  board.host.readRepoPath = undefined;
  await board.sweep();
  assert.equal(loadSignals(board.dir).length, 1);
});

test("A11-605: each stuck workflow's file is read once however many of its events are stuck, and none is read when nothing is stuck", async () => {
  const board = boardOver();
  const onRun = THREE_FAILED.map((each) => ({ ...each, runId: each.runId + 10, event: "workflow_run" }));
  board.host.workflowRuns.runs.set(AGENT_ORG, [...THREE_FAILED, ...onRun]);
  await board.sweep();
  assert.equal(loadSignals(board.dir).length, 2, "one signal for each stuck event, of one target");
  assert.equal(board.host.repoPaths.asked.length, 1);
  board.host.workflowRuns.runs.set(AGENT_ORG, [run(9, 1, "success"), { ...run(8, 1, "success"), event: "workflow_run" }]);
  board.clock.ms += READ_EVERY_MS;
  await board.sweep();
  assert.deepEqual(loadSignals(board.dir), []);
  assert.equal(board.host.repoPaths.asked.length, 1, "a run on each event started, so nothing is stuck and no file is read");
});

test("A11-605: a file that declares one stuck event and not another clears only the other", async () => {
  const board = boardOver();
  const onRun = THREE_FAILED.map((each) => ({ ...each, runId: each.runId + 10, event: "workflow_run" }));
  board.host.workflowRuns.runs.set(AGENT_ORG, [...THREE_FAILED, ...onRun]);
  holdFile(board.host, AGENT_ORG, REGENERATED);
  await board.sweep();
  assert.match(loadSignals(board.dir)[0]?.reason ?? "", /on workflow_run\)/);
  assert.equal(loadSignals(board.dir).length, 1);
});

/** Assert that a three-run stuck workflow reported under `path` is still reported, and its file was never read. */
async function assertKeptUnread(path: string): Promise<void> {
  const board = boardOver();
  board.host.workflowRuns.runs.set(AGENT_ORG, THREE_FAILED.map((each) => ({ ...each, workflow: path })));
  await board.sweep();
  assert.equal(loadSignals(board.dir).length, 1, path);
  assert.deepEqual(board.host.repoPaths.asked, [], path);
}

test("A11-605: a workflow path that is not a file of .github/workflows is kept and never read: Dependabot's own dynamic path, and a path that carries an @ref", async () => {
  for (const path of ["dynamic/dependabot/dependabot-updates", `${WORKFLOW}@refs/heads/main`]) await assertKeptUnread(path);
});

test("HEY-410: a workflow-runs read the board's stop cut off says nothing, keeps the record and asks of no further repository", async () => {
  const board = boardOver([AGENT_ORG, TOOLCHAIN]);
  board.host.workflowRuns.runs.set(AGENT_ORG, THREE_FAILED);
  board.host.workflowRuns.runs.set(TOOLCHAIN, THREE_FAILED);
  await board.sweep();
  const listed = loadSignals(board.dir);
  assert.equal(listed.length, 2);
  board.clock.ms += READ_EVERY_MS;
  const asked: string[] = [];
  board.host.recentWorkflowRuns = async (repository) => {
    asked.push(repository);
    markBoardStopping();
    return null;
  };
  const said = await captureStderr(() => takingStopBack(board.sweep));
  assert.deepEqual([said, asked, loadSignals(board.dir)], [[], [AGENT_ORG], listed]);
});
