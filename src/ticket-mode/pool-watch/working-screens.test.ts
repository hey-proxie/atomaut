// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, git, the tracker and the clock are injected fakes; nothing is spawned
/** HEY-427: a permission prompt on a pane herdr calls working is found, answered and recorded as one on a blocked pane is, and the screen reads that takes are bounded. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { paneFixture } from "../fixtures/pane/pane-fixtures.ts";
import { MAX_SAFETY_DECLINES } from "../pool-resume/pool-decline.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { herdrName } from "../pool/pool.ts";
import { runPlace } from "../pool/pool-state.ts";
import { sendToAgentAsync } from "../pool-resume/agent-pane.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { quickWatch } from "./quick-look.ts";
import { watch } from "./running-watch.ts";
import { logOf } from "../queue/run-log.ts";
import type { CountedRead } from "./working-screens.types.ts";

const KEY = "NBF-1";
const PANE = "w1:p1";
const PROMPT = paneFixture("safety-rm-2-1-348-subagent");
const OUTPUT = "● Running the tests.\n\n✻ Waiting for 1 background agent to finish\n\n❯\n  ? for shortcuts";
const PASS_MS = 30_000;

/** A run whose pane shows `screen` from its first pass as working, and the time that pass was. */
async function shown(screen: string) {
  const made = await working();
  made.herdr.screens.set(PANE, screen);
  await made.pass();
  return { ...made, since: made.clock.at };
}

/** A pool of `keys` started over fakes, every run listed as working, with a clock a test moves. */
async function working(keys: string[] = [KEY]) {
  const clock = { at: 1_000_000 };
  const made = poolFixture({ keys, max: keys.length, now: () => clock.at });
  await made.pool.tick();
  for (const key of keys) made.status.set(herdrName(key), "working");
  const calls = (word: string): string[][] => made.herdr.calls.filter((arguments_) => arguments_.includes(word));
  const context = newPoolContext(made.store, made.deps({}));
  const pass = async (): Promise<void> => {
    clock.at += PASS_MS;
    await watch(context);
  };
  return { ...made, clock, context, pass, run: () => made.entry(KEY), keys: () => calls("send-keys"), prompts: () => calls("prompt"), reads: () => calls("read") };
}

test("HEY-427: a subagent's prompt on a working pane is answered within 2 minutes, recorded with its name, and told once the prompt is gone", async () => {
  const made = await shown(PROMPT);
  while (made.keys().length === 0 && made.clock.at - made.since < 120_000) await made.pass();
  assert.deepEqual(made.keys().map((arguments_) => arguments_.slice(-2)), [[PANE, "esc"]]);
  assert.ok(made.clock.at - made.since <= 90_000, `found after ${made.clock.at - made.since} ms`);
  assert.deepEqual([made.run().declined?.agent, made.run().declined?.count, made.run().waiting], ["general-purpose", 1, false]);
  assert.equal(made.prompts().length, 0, "no message in the pass that pressed Esc");
  made.herdr.screens.set(PANE, OUTPUT);
  await made.pass();
  assert.deepEqual([made.keys().length, made.prompts().length, made.run().declined?.told], [1, 1, true]);
});

test("HEY-427: a working pane that shows only output is sent no key and no message", async () => {
  const made = await shown(OUTPUT);
  for (let count = 0; count < 6; count += 1) await made.pass();
  assert.ok(made.reads().length > 0, "the pane was read");
  assert.deepEqual([made.keys(), made.prompts(), made.run().waiting], [[], [], false]);
});

test("HEY-427: a second prompt up after the first Esc gets another Esc, and no message is sent while one is up", async () => {
  const made = await shown(PROMPT);
  while (made.keys().length < 2 && made.clock.at - made.since < 180_000) await made.pass();
  assert.deepEqual([made.keys().length, made.prompts().length, made.run().declined?.count], [2, 0, 2]);
});

test("HEY-427: a screen that cannot be read after an Esc is sent no message", async () => {
  const made = await shown(PROMPT);
  await made.pass();
  await made.pass();
  assert.equal(made.keys().length, 1);
  made.herdr.reading.refusal = "herdr is busy";
  await made.pass();
  assert.deepEqual([made.prompts().length, made.run().declined?.told, made.run().waiting], [0, false, false]);
});

test("HEY-427: a prompt past the limit reads Needs you, and stays so on the next pass, a quick look and a failed read", async () => {
  const made = await shown(PROMPT);
  while (made.run().waiting !== true && made.clock.at - made.since < 300_000) await made.pass();
  assert.deepEqual([made.keys().length, made.run().waiting], [MAX_SAFETY_DECLINES, true]);
  await made.pass();
  await quickWatch(made.context);
  made.herdr.reading.refusal = "herdr is busy";
  await made.pass();
  assert.deepEqual([made.keys().length, made.run().waiting], [MAX_SAFETY_DECLINES, true]);
  assert.equal(logOf(made.store.get(), KEY).some((event) => event.kind === "answered"), false, "it never flipped back");
});

/** The reads of one pass of the pool `made`, which makes at most 3, with a quick look after it that makes none. */
async function readsOfOnePass(made: Awaited<ReturnType<typeof working>>): Promise<CountedRead[]> {
  const before = made.reads().length;
  await made.pass();
  const reads = made.reads().slice(before);
  assert.ok(reads.length <= 3, `${reads.length} reads in one pass`);
  await quickWatch(made.context);
  assert.equal(made.reads().length, before + reads.length, "a quick look reads none");
  return reads.map((arguments_) => ({ pane: arguments_[arguments_.indexOf("read") + 1], at: made.clock.at }));
}

test("HEY-427: with 5 working panes a pass makes at most 3 screen reads, every pane is read within 90 s of being due, and a quick look makes none", async () => {
  const keys = [1, 2, 3, 4, 5].map((number) => `NBF-${number}`);
  const made = await working(keys);
  await made.pass();
  const firstDue = made.clock.at + 45_000;
  const counted: CountedRead[] = [];
  for (let count = 0; count < 8; count += 1) counted.push(...(await readsOfOnePass(made)));
  for (let from = firstDue; from + 90_000 <= made.clock.at; from += PASS_MS) {
    const panes = new Set(counted.filter(({ at }) => at > from && at <= from + 90_000).map(({ pane }) => pane));
    assert.equal(panes.size, 5, `panes read in the 90 s from ${from}`);
  }
});

test("HEY-427: a run on Needs you stays so when the first read after a restart fails", async () => {
  const made = await shown(PROMPT);
  while (made.run().waiting !== true && made.clock.at - made.since < 300_000) await made.pass();
  made.herdr.reading.refusal = "herdr is busy";
  await watch(newPoolContext(made.store, made.deps({})));
  assert.deepEqual([made.run().waiting, made.prompts().length], [true, 0]);
});

test("HEY-427: a message of the board's is not typed to a working pane that shows a prompt, whether or not a pass has read it", async () => {
  const made = await working();
  made.herdr.screens.set(PANE, PROMPT);
  const place = runPlace(made.context, made.run());
  assert.equal(await sendToAgentAsync(made.context, place, "your wait ended"), "agent_blocked: its pane shows a dialog");
  assert.deepEqual(made.prompts(), []);
  made.herdr.screens.set(PANE, OUTPUT);
  assert.equal(await sendToAgentAsync(made.context, place, "your wait ended"), null);
  assert.equal(made.prompts().length, 1);
});

const menu = (...lines: string[]): string => [...lines, "Enter to confirm · Esc to cancel"].join("\n");
const OTHER_DIALOGS = {
  "a trust question": menu("Is this a directory you created or one you trust?", "❯ 1. Yes, proceed", "  2. No, exit"),
  "a dialog the board does not know": menu("Do you want to enable this server?", "❯ 1. Yes", "  2. No"),
  "the resume menu": menu("This session is large.", "❯ 1. Resume from summary", "  2. Resume full session as-is"),
};

for (const [which, screen] of Object.entries(OTHER_DIALOGS)) {
  test(`HEY-427: a message of the board's is not typed to a working pane that shows ${which}`, async () => {
    const made = await working();
    made.herdr.screens.set(PANE, screen);
    const place = runPlace(made.context, made.run());
    assert.equal(await sendToAgentAsync(made.context, place, "your wait ended"), "agent_blocked: its pane shows a dialog");
    assert.deepEqual(made.prompts(), []);
  });
}
