// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the code host and the clock are injected
/** module: HEY-447 -- a run that only waits holds no slot: on a full board the next ticket starts, and the woken run goes on over the maximum */
import assert from "node:assert/strict";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import type { CiRun } from "../../../plugins/contracts/code-host.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { slotsHeld } from "../../queue/queue-transitions.ts";
import { poolFixture } from "../pool-fixture.ts";
import { herdrName } from "../pool.ts";

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 26, 18, 0, 0);
const REPO = "a11ign/agent-org";
const CI = `${REPO}#9`;
/** The pane NBF-1's agent is in, which every prompt reaches it by. */
const PANE = "w1:p1";
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const ciRun = (status: CiRun["status"], conclusion: string | null): CiRun => ({ status, conclusion, url: `https://github.com/${REPO}/actions/runs/9`, name: "ci", jobs: { done: 0, total: 1 } });

/** A board of `max` 1 with `keys` queued, whose NBF-1 has declared `waiting` and gone idle at `T0`. */
async function fullBoard(waiting: Record<string, unknown>, keys: readonly string[] = ["NBF-1", "NBF-2"]) {
  let clock = T0;
  let load = 1;
  const codeHost = createFakeCodeHost();
  codeHost.ciRuns.runs.set(CI, ciRun("in_progress", null));
  const made = poolFixture({ keys, max: 1, now: () => clock });
  const pool = made.restart({ codeHost, load: () => ({ load, cores: 14 }) });
  const tick = async () => {
    await pool.tick();
    await flush();
    await pool.tick();
    await flush();
  };
  const see = (key: string, status: string) => made.status.set(herdrName(key), status);
  const write = (key: string, outcome: Record<string, unknown>) => {
    const file = join(ticketDirectory(made.settings, key), "outcome.json");
    writeFileSync(file, JSON.stringify(outcome));
    utimesSync(file, new Date(clock), new Date(clock));
    see(key, "idle");
  };
  await tick();
  see("NBF-1", "working");
  await tick();
  write("NBF-1", { kind: "working", reason: "waiting", ...waiting });
  await tick();
  return {
    tick, see, write, codeHost,
    passTo: async (time: number) => { clock = time; await tick(); },
    overload: () => { load = 20; },
    phase: (key: string) => made.entry(key).phase,
    note: () => made.entry("NBF-1").working,
    held: () => slotsHeld(made.store.get()),
    wakes: () => made.herdr.calls.filter((arguments_) => arguments_.includes("prompt") && arguments_.includes(PANE) && /^(Your wait|What you waited)/.test(String(arguments_.at(-1)))),
  };
}

const DECLARED = { waitingOn: [{ ciRun: CI }], until: new Date(T0 + 48 * 60 * MIN).toISOString() };
const WORDS = { waitingOn: "the watcher", until: new Date(T0 + 48 * 60 * MIN).toISOString() };

for (const [name, waiting] of [["declared events", DECLARED], ["plain words", WORDS]] as const) {
  test(`HEY-447: on a board at its maximum, a run waiting on ${name} frees its slot after more than 10 idle minutes and the next ticket starts`, async () => {
    const board = await fullBoard(waiting);
    assert.equal(board.phase("NBF-2"), "queued");
    await board.passTo(T0 + 10 * MIN);
    assert.equal(board.phase("NBF-2"), "queued", "10 minutes is not yet more than 10");
    await board.passTo(T0 + 10 * MIN + 1);
    assert.equal(board.phase("NBF-2"), "running");
    assert.equal(board.phase("NBF-1"), "running");
  });
}

test("HEY-447: a waiting run's freed slot starts nothing while the host's load is past its cores", async () => {
  const board = await fullBoard(WORDS);
  board.overload();
  await board.passTo(T0 + 11 * MIN);
  assert.equal(board.held(), 0, "the slot is free");
  assert.equal(board.phase("NBF-2"), "queued");
});

test("HEY-447: a waiting run woken on a full board goes on at once, one over the maximum, and nothing more starts until the board is under it", async () => {
  const board = await fullBoard(DECLARED, ["NBF-1", "NBF-2", "NBF-3"]);
  await board.passTo(T0 + 11 * MIN);
  board.see("NBF-2", "working");
  assert.equal(board.phase("NBF-2"), "running");
  assert.deepEqual(board.wakes(), []);

  board.codeHost.ciRuns.runs.set(CI, ciRun("completed", "success"));
  await board.passTo(T0 + 13 * MIN);
  await board.passTo(T0 + 14 * MIN);
  assert.equal(board.wakes().length, 1, "woken once in its own pane");
  assert.equal(board.phase("NBF-1"), "running");
  assert.equal(board.held(), 2, "over the maximum of 1");
  assert.equal(board.phase("NBF-3"), "queued");

  board.write("NBF-2", { kind: "checked", reason: "nothing to do" });
  await board.passTo(T0 + 15 * MIN);
  assert.equal(board.phase("NBF-2"), "finished");
  assert.equal(board.phase("NBF-3"), "queued", "NBF-1 still holds the one slot");

  board.see("NBF-1", "working");
  await board.passTo(T0 + 16 * MIN);
  board.write("NBF-1", { kind: "checked", reason: "done waiting" });
  await board.passTo(T0 + 17 * MIN);
  assert.equal(board.phase("NBF-3"), "running");
});
