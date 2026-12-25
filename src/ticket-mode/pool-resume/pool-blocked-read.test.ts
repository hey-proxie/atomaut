// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, git, the tracker and the clock are injected; the pool is driven over fakes and nothing is spawned
/**
 * HEY-214: a run whose agent turns waiting while its pane gives no dialog logs one line saying whether herdr refused the read or the pane showed no dialog, with the pane's redacted end, once per waiting episode.
 * The needs-you event is raised as before.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { boardLogOf } from "../board-log/board-log-capture.ts";
import { PRIVATE_ADDRESS, paneFixture } from "../fixtures/pane/pane-fixtures.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { herdrName } from "../pool/pool.ts";
import { logOf } from "../queue/run-log.ts";
import { paneTail } from "./pool-blocked-read.ts";
import { ASK_USER } from "../pane-screen/safety-prompt-fixture.ts";

const KEY = "NBF-1";
/**
 * The board's lines about what an agent read, without the `ticket:serve: ` prefix and the newline the log adds.
 *
 * @param lines every line the board logged
 */
const sayings = (lines: readonly string[]): string[] => lines.filter((line) => line.includes("its agent reads")).map((line) => line.replace(/^ticket:serve: /, "").trimEnd());

type Board = Awaited<ReturnType<typeof running>>;

/**
 * What the board says of the agent's read when NBF-1 turns blocked on a pane showing `pane`.
 *
 * @param pane the text its pane shows
 */
async function sayingsWhenBlockedOn(pane: string): Promise<string[]> {
  const made = await running();
  block(made, pane);
  return sayings(await boardLogOf(() => made.pool.tick()));
}

const block = (made: Board, pane: string) => {
  made.status.set(herdrName(KEY), "blocked");
  made.herdr.screens.set("w1:p1", pane);
};
/** NBF-1 started in workspace w1 and running; its agent not yet blocked. */
async function running() {
  const made = await poolFixture({ keys: [KEY] });
  await made.pool.tick();
  return made;
}
const needsYou = (made: Board): number => logOf(made.store.get(), KEY).filter((event) => event.kind === "needs-you").length;

test("HEY-214: a failed read is logged with herdr's refusal", async () => {
  const made = await running();
  block(made, "anything");
  made.herdr.reading.refusal = "pane w1:p1 is not readable";
  const lines = sayings(await boardLogOf(() => made.pool.tick()));
  assert.deepEqual(lines, [`${KEY}: its agent reads blocked and its pane could not be read (pane w1:p1 is not readable)`]);
  assert.equal(needsYou(made), 1, "the needs-you event is still raised");
});

test("HEY-214: no dialog is logged with the redacted tail", async () => {
  const made = await running();
  block(made, `building\nconnecting to ${PRIVATE_ADDRESS}\n\n\nwaiting\n`);
  const lines = sayings(await boardLogOf(() => made.pool.tick()));
  assert.equal(lines.length, 1);
  assert.match(lines[0], new RegExp(String.raw`^${KEY}: its agent reads blocked and the board found no dialog on its pane; its last lines: building ⏎ connecting to \[redacted: .*\] ⏎ waiting`));
  assert.ok(!lines[0].includes(PRIVATE_ADDRESS), "the private address is not logged");
  assert.equal(needsYou(made), 1);
});

test("HEY-214: an empty pane says it is empty", async () => {
  const made = await running();
  block(made, "  \n\n");
  const lines = sayings(await boardLogOf(() => made.pool.tick()));
  assert.deepEqual(lines, [`${KEY}: its agent reads blocked and the board found no dialog on its pane; its pane is empty`]);
});

test("HEY-214: once per episode", async () => {
  const made = await running();
  block(made, "plain output");
  const first = sayings(await boardLogOf(async () => { await made.pool.tick(); await made.pool.tick(); }));
  assert.equal(first.length, 1, "two passes while blocked give one line");
  made.status.set(herdrName(KEY), "working");
  assert.deepEqual(sayings(await boardLogOf(() => made.pool.tick())), [], "a working run logs nothing");
  made.status.set(herdrName(KEY), "blocked");
  assert.equal(sayings(await boardLogOf(() => made.pool.tick())).length, 1, "blocked again after an answer logs again");
});

test("HEY-214: a pane that shows a dialog the board reads logs no such line", async () => {
  for (const pane of [paneFixture("safety-rm-2-1-348"), ASK_USER]) assert.deepEqual(await sayingsWhenBlockedOn(pane), []);
});

test("HEY-214: the tail keeps the last 20 lines and the end of an over-long one", () => {
  const lines = Array.from({ length: 30 }, (_, at) => `line ${at}`).join("\n");
  assert.equal(paneTail(lines).split(" ⏎ ").length, 20);
  assert.ok(paneTail(lines).endsWith("line 29"));
  assert.equal(paneTail("x".repeat(3000) + "END").length, 1000);
  assert.ok(paneTail("x".repeat(3000) + "END").endsWith("END"));
});
