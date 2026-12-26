// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the code host is the in-memory fake, the queue is in memory and the state directory is temporary
/**
 * HEY-23: the sweep reads the stacked pull requests of a repository only while a check watches them, throttled, logs a source it cannot read, and only ever reads
 */
import type { Restore, WorkStep } from "./sweep-stack-merge.types.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { CodeHost, StackSettle } from "../../plugins/contracts/code-host.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { CheckRecord } from "./checks.ts";
import { parseObserve } from "./observe.ts";
import { afterMergeChecksPath, loadChecks, saveChecks } from "./store.ts";
import { syncAfterMergeChecks } from "./sweep.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const REPOSITORY = "a11ign/agent-org";
const BEGAN = Date.parse("2026-11-02T10:00:00Z");
const ID = "HEY-23#1";

const settle = (over: Partial<StackSettle> = {}): StackSettle =>
  ({ number: 2001, url: `https://github.com/${REPOSITORY}/pull/2001`, how: "queued", actor: "arm-bot[bot]", bot: true, at: BEGAN + 2 * 60 * MINUTE + 10 * MINUTE, ...over });

/** The sweep over a temporary state directory and the fake code host, holding one open `stack-merge` check whose window began at {@link BEGAN}; `host` is the code host the sweep reads (the fake unless a test gives another). */
function world(host: CodeHost = createFakeCodeHost()) {
  const stateDirectory = temporaryDirectory("stack-merge-sweep-");
  const clock = { at: BEGAN + 3 * 60 * MINUTE };
  const queue = { entries: [] };
  const store = { get: () => queue as unknown as Queue, set: (next: Queue) => { Object.assign(queue, next); } };
  const context = { settings: { stateDir: stateDirectory, plan: String.raw`-plan-[^/]*\.md$`, writer: null }, store, source: { comment: async () => undefined }, codeHost: host, now: () => clock.at, hook: { bin: "/tool/src/bin.ts" } } as never;
  const path = afterMergeChecksPath(stateDirectory);
  const spec = parseObserve(`stack-merge ${REPOSITORY}`, { pass: "present", window: "30d" });
  assert.ok(typeof spec === "object");
  const check: CheckRecord = { id: ID, key: "HEY-23", url: null, line: "A stacked pull request is queued by the arm bot.", owner: null, runner: "board", evidence: "the pull request", listedAt: BEGAN - DAY, state: "open", observe: { spec, from: BEGAN - DAY, began: BEGAN } };
  saveChecks(path, { checks: { [ID]: check } });
  return { clock, sweep: () => syncAfterMergeChecks(context), check: () => loadChecks(path).checks[ID], path, stateDir: stateDirectory };
}

/**
 * What `fn` wrote to the sweep's log (stderr) while it ran.
 *
 * @param work what runs while the log is read
 */
async function logged(work: WorkStep): Promise<string[]> {
  const written: string[] = [];
  const restore = capturing(written);
  try {
    await work();
    return written;
  } finally {
    restore();
  }
}

/**
 * Replaces stderr's `write` with one that keeps what it is given in `written`, and says how to put it back.
 *
 * @param written where what is written is kept
 */
function capturing(written: string[]): Restore {
  const write = process.stderr.write;
  process.stderr.write = ((chunk: unknown) => { written.push(String(chunk)); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

test("HEY-23: the sweep reads the stacked settles from when the watch began and closes the check passed on a stacked pull request the arm bot queued", async () => {
  const host = createFakeCodeHost();
  host.stackSettles.settles.set(REPOSITORY, [settle()]);
  const board = world(host);
  await board.sweep();
  assert.deepEqual(host.stackSettles.asked, [{ repository: REPOSITORY, since: BEGAN }]);
  const { state, closedBy, result } = board.check();
  assert.deepEqual([state, closedBy], ["passed", "board"]);
  assert.equal(result, "a11ign/agent-org#2001 queued by arm-bot[bot] (a bot) at 2026-11-02 12:10");
});

test("HEY-23: a settle a person made leaves the check open, and a settle from before the watch began is not even read", async () => {
  const host = createFakeCodeHost();
  host.stackSettles.settles.set(REPOSITORY, [settle({ number: 2002, actor: "DanBeckDev", bot: false }), settle({ number: 2003, at: BEGAN - 1 })]);
  const board = world(host);
  await board.sweep();
  assert.equal(board.check().state, "open");
  assert.equal(board.check().runner, "board");
  board.clock.at = BEGAN + 30 * DAY;
  host.stackSettles.asked.length = 0;
  await board.sweep();
  assert.equal(board.check().runner, "agent", "the window closed: it is handed on");
  assert.match(board.check().handedOff ?? "", /#2002 queued by DanBeckDev/);
  assert.doesNotMatch(board.check().handedOff ?? "", /#2003/);
});

test("HEY-23: the sweep reads a repository at most every five minutes", async () => {
  const host = createFakeCodeHost();
  host.stackSettles.settles.set(REPOSITORY, []);
  const board = world(host);
  await board.sweep();
  board.clock.at += MINUTE;
  await board.sweep();
  assert.equal(host.stackSettles.asked.length, 1, "a minute later it is the kept answer");
  board.clock.at += 5 * MINUTE;
  await board.sweep();
  assert.equal(host.stackSettles.asked.length, 2);
});

test("HEY-23: no repository is read while no open board check watches it", async () => {
  const host = createFakeCodeHost();
  host.stackSettles.settles.set(REPOSITORY, [settle()]);
  const board = world(host);
  saveChecks(board.path, { checks: { [ID]: { ...board.check(), runner: "agent" } } });
  await board.sweep();
  assert.deepEqual(host.stackSettles.asked, []);
  assert.deepEqual(host.calls.filter((call) => call.startsWith("readStackSettles")), []);
});

test("HEY-23: a source the code host cannot answer leaves the check open, closes nothing, and is logged", async () => {
  const host = createFakeCodeHost();
  const board = world(host);
  const lines = await logged(() => board.sweep());
  assert.deepEqual(host.stackSettles.asked.map(({ repository }) => repository), [REPOSITORY], "the host was asked and answered null");
  assert.equal(board.check().state, "open");
  assert.equal(board.check().runner, "board");
  assert.match(lines.join(""), /the code host could not read the stacked pull requests of a11ign\/agent-org/);
});

test("HEY-23: a read that throws leaves the check open, closes nothing, and logs why", async () => {
  const host = createFakeCodeHost();
  host.stackSettles.refusal = "gh: HTTP 502";
  const board = world(host);
  const lines = await logged(() => board.sweep());
  assert.equal(board.check().state, "open");
  assert.equal(board.check().runner, "board");
  assert.match(lines.join(""), /the stacked pull requests of a11ign\/agent-org could not be read for the After-merge checks that watch them: gh: HTTP 502/);
});

test("HEY-23: a code host that has no such read leaves the check open and says so; a window that closes meanwhile is handed to an agent", async () => {
  const { readStackSettles: _unread, ...without } = createFakeCodeHost();
  void _unread;
  const board = world(without as unknown as CodeHost);
  const lines = await logged(() => board.sweep());
  assert.equal(board.check().state, "open");
  assert.equal(board.check().runner, "board");
  assert.match(lines.join(""), /the code host cannot read the stacked pull requests of a11ign\/agent-org/);
  board.clock.at = BEGAN + 30 * DAY;
  await logged(() => board.sweep());
  assert.equal(board.check().runner, "agent");
  assert.notEqual(board.check().state, "passed");
});

test("HEY-23: the watch changes nothing on the code host: the only calls the fake records are reads of stacked settles", async () => {
  const host = createFakeCodeHost();
  host.stackSettles.settles.set(REPOSITORY, [settle({ actor: "DanBeckDev", bot: false })]);
  const board = world(host);
  await board.sweep();
  board.clock.at = BEGAN + 30 * DAY;
  await board.sweep();
  assert.ok(host.calls.length > 0);
  assert.deepEqual(host.calls.filter((call) => !call.startsWith("readStackSettles ")), []);
  assert.deepEqual([host.armed, host.closes.closed, host.comments.posted, host.stackMerges.requests, host.checksAndClaims.reruns, host.checksAndClaims.runReruns], [[], [], [], [], [], []]);
});

test("HEY-448: a watched branch whose runs keep failing is an error although another branch of the repository answers", async () => {
  const host = createFakeCodeHost();
  host.readBranchCi = async (_repository, branch) => {
    if (branch === "release") throw new Error("gh: HTTP 502");
    return [];
  };
  const board = world(host);
  saveChecks(board.path, { checks: { "HEY-23#2": ciHistoryCheck("HEY-23#2", "release"), "HEY-23#3": ciHistoryCheck("HEY-23#3", "main") } });
  const lines = await logged(async () => {
    for (let at = 0; at < 5; at += 1) {
      await board.sweep();
      board.clock.at += 3 * MINUTE;
    }
  });
  assert.equal(lines.filter((line) => line.includes("the code host's runs of") && line.trimEnd().endsWith("level=error")).length, 1, lines.join(""));
});

/** An open board check `id` that watches the CI history of `branch`. */
function ciHistoryCheck(id: string, branch: string): CheckRecord {
  const spec = parseObserve(`ci-history ${REPOSITORY} ci.yml ${branch}`, { pass: "absent", window: "30d" });
  assert.ok(typeof spec === "object");
  return { id, key: "HEY-23", url: null, line: "CI stays green.", owner: null, runner: "board", evidence: "the runs", listedAt: BEGAN - DAY, state: "open", observe: { spec, from: BEGAN - DAY, began: BEGAN } };
}
