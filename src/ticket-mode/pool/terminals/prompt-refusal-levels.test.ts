// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, git, the tracker and the clock are injected fakes; nothing is spawned
/** HEY-426: each sender says whether it sends a refused prompt again, and its lines are levelled so. herdr's own line is written by the real `herdrThroughClient`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { shapeOf } from "../../../monitoring/own-journal/rules.ts";
import { boardLogOf } from "../../board-log/board-log-capture.ts";
import { resumeRun } from "../../pool-resume/pool-resume.ts";
import { pauseRunForHold } from "../../pool-watch/run-hold.ts";
import { runPlace } from "../pool-state.ts";
import { followTicketTexts } from "../../pool-ticket-text/pool-ticket-text.ts";
import { promptBackgroundGone, wakeWorker } from "../../pool-watch/run-wake.ts";
import { replace } from "../../queue/queue-entries-and-outcomes.ts";
import { MAX_WAKE_TRIES } from "../../wait-on/wait-note.ts";
import { newPoolContext } from "../pool-context.ts";
import { poolFixture } from "../pool-fixture.ts";
import { herdrThroughClient } from "../pool-herdr.ts";
import type { Act } from "./prompt-refusal-levels.types.ts";

const KEY = "NBF-1";
const BLOCKED = `{"error":{"code":"agent_blocked","message":"agent w1:p1 is blocked"},"id":"cli:agent:prompt"}\n`;

/** NBF-1 running, and a context whose herdr refuses every prompt as blocked. */
async function refusingRun() {
  const made = poolFixture({ keys: [KEY] });
  await made.pool.tick();
  const exec = async (_file: string, arguments_: readonly string[]) => (arguments_.includes("prompt")
    ? { status: 1, stdout: "", stderr: BLOCKED }
    : { status: 0, stdout: made.herdr.run([...arguments_]), stderr: "" });
  const context = newPoolContext(made.store, made.deps({ herdrAsync: herdrThroughClient({ exec }) }));
  return { ...made, context };
}

async function levelsOf(act: Act): Promise<string[]> {
  const said = await boardLogOf(async () => { await act(); });
  const lines = said.join("").split("\n").filter(Boolean);
  return lines.map((line) => shapeOf({ _SYSTEMD_USER_UNIT: "atomaut-instance.service" }, line).level);
}

test("HEY-426: a ticket change herdr refuses as blocked is one info line", async () => {
  const { context, store } = await refusingRun();
  store.set(replace(store.get(), KEY, (entry) => ({ ...entry, briefedAgainst: { description: "old", hash: "old", updatedAt: "2026-01-01T00:00:00Z", readAt: 0 } })));
  const read = async () => new Map([[KEY, { description: "new", updatedAt: "2026-02-01T00:00:00Z" }]]);
  assert.deepEqual(await levelsOf(() => followTicketTexts(context, read)), ["info"]);
});

test("HEY-426: the background-gone prompt is sent once, so its refusal is an error", async () => {
  const { context, entry } = await refusingRun();
  assert.deepEqual(await levelsOf(() => promptBackgroundGone(context, entry(KEY))), ["error", "error"]);
});

for (const [tries, levels] of [[0, ["info"]], [MAX_WAKE_TRIES - 1, ["error", "error"]]] as const) {
  test(`HEY-426: a wake refused after ${tries} tries is levelled ${levels[0]}`, async () => {
    const { context, entry } = await refusingRun();
    const woke = { at: 1, why: "finished" as const };
    const note = { at: 0, reason: "waiting", woke, wakeTries: tries };
    assert.deepEqual(await levelsOf(() => wakeWorker(context, { entry: entry(KEY), note, woke, judged: null })), levels);
  });
}

for (const [after, working, levels] of [["idle", undefined, ["info"]], ["restart", undefined, ["info"]], ["restart", { at: 0, reason: "waiting", waitingOn: "a job", until: 1e12 }, ["error", "error"]]] as const) {
  test(`HEY-426: a refused ${after} resume ${working === undefined ? "" : "of a run on its wait "}is logged ${levels[0]}`, async () => {
    const { context, store, entry } = await refusingRun();
    if (working !== undefined) store.set(replace(store.get(), KEY, (held) => ({ ...held, working })));
    const note = { at: 1, after };
    assert.deepEqual(await levelsOf(() => resumeRun(context, entry(KEY), { place: runPlace(context, entry(KEY)), note })), levels);
  });
}

test("HEY-426: an allowance prompt herdr refused is an error once the hold is dropped with the run not told", async () => {
  const { context, store, entry } = await refusingRun();
  store.set(replace(store.get(), KEY, (held) => ({ ...held, allowance: { text: "limit", until: -1e9, since: 0 } })));
  const pass = (seen: string) => levelsOf(() => pauseRunForHold(context, { entry: entry(KEY), name: runPlace(context, entry(KEY)).name } as never, seen));
  assert.deepEqual(await pass("idle"), ["info"]);
  assert.equal(entry(KEY).allowance?.untold, true, "kept on the run, so a restarted board still says it");
  const dropped = await pass("blocked");
  assert.equal(dropped.filter((level) => level === "error").length, 1);
  assert.equal(entry(KEY).allowance, undefined);
});
