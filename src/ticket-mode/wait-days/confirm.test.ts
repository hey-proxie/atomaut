// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the code host is a stub, and the record is in a temporary state folder
/** HEY-33: a wait still held on a pull request that merged without the board reading it is recorded as on merged files. */
import { test } from "node:test";
import { setImmediate as settled } from "node:timers/promises";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import { loadWaitDays, noteWaitDay, waitDaysPath } from "./file.ts";
import { isBreach, waitLength } from "./record.ts";
import { at, holderAndWaiter, MERGED_PULL, OPEN_PULL } from "./wait-days-fixture.ts";
import type { QueueAt } from "./confirm.types.ts";
import assert from "node:assert/strict";

const held = () => holderAndWaiter({ merged: false, since: at("13:25") });

/** A11-229 waiting since 13:25 on #18, which the board reads open: the passes at each of `clocks` over the queue `queueAt` it, the host answering `states` in turn. */
async function passes(clocks: readonly string[], states: readonly (string | null)[], queueAt: QueueAt = held) {
  const stateDirectory = temporaryDirectory("wait-days-confirm-");
  const asked: string[] = [];
  const answers = [...states];
  const context = { settings: { stateDir: stateDirectory }, codeHost: { readPullState: async (url: string) => { asked.push(url); return answers.shift() ?? null; } } } as unknown as PoolContext;
  for (const clock of clocks) {
    noteWaitDay(context, queueAt(clock), at(clock));
    await settled();
  }
  return { asked, wait: loadWaitDays(waitDaysPath(stateDirectory))!.days["2026-12-16"].waits["A11-229>A11-232"] };
}

test("HEY-33: two reads of the host that say merged, ten minutes apart, mark a wait the board still holds as on merged files", async () => {
  const { asked, wait } = await passes(["15:15", "15:20", "15:25", "15:30"], ["MERGED", "MERGED"]);
  assert.equal(asked.length, 2, "once every ten minutes");
  assert.deepEqual([wait.merged, waitLength(wait), isBreach(wait)], [true, 125 * 60_000, true]);
});

test("HEY-33: one read that says merged is an ordinary merge the board has yet to read, and marks nothing", async () => {
  const { wait } = await passes(["15:15", "15:20"], ["MERGED"]);
  assert.equal(wait.merged, false);
});

test("HEY-33: a pull request the host says is open, or cannot read, is not merged", async () => {
  const open = await passes(["15:15", "15:25", "15:35"], ["OPEN", "OPEN", "OPEN"]);
  assert.equal(open.wait.merged, false);
  const unread = await passes(["15:15", "15:25", "15:35"], ["MERGED", null, null]);
  assert.equal(unread.wait.merged, false);
});

test("HEY-33: the host is not asked about a wait far from two hours", async () => {
  const { asked } = await passes(["14:00", "15:00"], []);
  assert.deepEqual(asked, []);
});

test("HEY-33: a holder's merged pull request that lost its recorded files is still the one asked about and marked", async () => {
  const forgotten = replace(held(), "A11-232", (entry) => ({ ...entry, pullFiles: { [OPEN_PULL]: ["README.md"] } }));
  const { asked, wait } = await passes(["15:15", "15:25", "15:30"], ["MERGED", "MERGED"], (clock) => (clock === "15:15" ? held() : forgotten));
  assert.equal(asked.length, 2);
  assert.deepEqual([wait.pull, wait.merged], [MERGED_PULL, true]);
});

test("HEY-33: a read that said merged during a wait that ended is not the first of the two for a later wait", async () => {
  const gone = replace(held(), "A11-229", ({ waitSince: _since, ...entry }) => entry);
  const { asked, wait } = await passes(["15:15", "15:20", "15:30", "15:35"], ["MERGED", "MERGED"], (clock) => (clock === "15:20" ? gone : held()));
  assert.deepEqual([asked.length, wait.merged], [2, false]);
});

test("HEY-33: a wait that drops out and comes back does not ask the host again within ten minutes", async () => {
  const gone = replace(held(), "A11-229", ({ waitSince: _since, ...entry }) => entry);
  const { asked } = await passes(["15:15", "15:18", "15:20"], ["MERGED", "MERGED"], (clock) => (clock === "15:18" ? gone : held()));
  assert.equal(asked.length, 1);
});
