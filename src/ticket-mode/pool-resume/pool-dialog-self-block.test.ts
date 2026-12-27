/**
 * HEY-471: a dialog the board cannot classify that says Claude Code will block the request by itself is left to do so, until a minute after the time it names. Nothing is ever pressed in it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { boardLogOf } from "../board-log/board-log-capture.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { herdrName } from "../pool/pool.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import { ASK_USER, BOX } from "../pane-screen/safety-prompt-fixture.ts";
import { isHeldForPass } from "./pool-dialog-restart.ts";
import { readSafetyPrompt } from "../pane-screen/safety-prompt.ts";

const KEY = "NBF-1";
const START = 1_000_000;
const NOTICE = "⚠ Claude Code will automatically block this request in";

const notice = (time: string): string => `${NOTICE} ${time}, to avoid holding up an unattended session`;
/** An unknown dialog asking `question`, with `lines` above its choices: the notice, or nothing. */
const dialog = (lines: readonly string[], question = "Which database should the migration use?"): string =>
  ["● Bash(…)", "─".repeat(60), question, "", ...lines, "", "❯ 1. Postgres", "  2. SQLite", "  3. Type something else"].join("\n");
const blocking = (time: string, question = "Which database should the migration use?"): string =>
  ["● Bash(…)", "─".repeat(60), question, notice(time), "❯ 1. Postgres", "  2. SQLite", "  3. Type something else"].join("\n");
const gone = dialog([]);

async function blockedOn(pane: string) {
  const clock = { now: START };
  const made = poolFixture({ keys: [KEY], now: () => clock.now });
  await made.pool.tick();
  made.status.set(herdrName(KEY), "blocked");
  const show = (text: string) => made.herdr.screens.set("w1:p1", text);
  show(pane);
  const passAt = async (seconds: number) => {
    clock.now = START + seconds * 1000;
    await made.pool.tick();
  };
  const run = () => made.entry(KEY);
  const state = () => [run().workspace, run().fallbacks, run().waiting];
  const keys = () => made.herdr.calls.filter((arguments_) => arguments_.includes("send-keys"));
  return { ...made, clock, show, passAt, run, state, keys };
}

const HELD = ["w1", undefined, undefined];
const RESTARTED = ["unknown-dialog"] as const;

test("HEY-471: a dialog that names 2:00 is neither restarted nor marked waiting at 2:59, and is restarted at 3:00", async () => {
  const made = await blockedOn(blocking("2:00"));
  await made.passAt(0);
  await made.passAt(30);
  assert.deepEqual(made.state(), HELD);
  await made.passAt(179);
  assert.deepEqual(made.state(), HELD);
  await made.passAt(180);
  assert.deepEqual(made.run().fallbacks, RESTARTED);
  assert.deepEqual(made.keys(), []);
});

test("HEY-471: a falling countdown, and a notice that goes away, keep the first deadline", async () => {
  const made = await blockedOn(blocking("2:00"));
  await made.passAt(0);
  made.show(blocking("1:00"));
  await made.passAt(60);
  made.show(blocking("0:01"));
  await made.passAt(119);
  made.show(gone);
  await made.passAt(150);
  await made.passAt(179);
  assert.deepEqual(made.state(), HELD);
  await made.passAt(180);
  assert.deepEqual(made.run().fallbacks, RESTARTED);
  assert.deepEqual(made.keys(), []);
});

test("HEY-471: another self-blocking dialog gets a deadline of its own", async () => {
  const made = await blockedOn(blocking("2:00"));
  await made.passAt(0);
  made.show(blocking("2:00", "Which cache should the service use?"));
  await made.passAt(150);
  await made.passAt(181);
  assert.deepEqual(made.state(), HELD);
  await made.passAt(330);
  assert.deepEqual(made.run().fallbacks, RESTARTED);
});

test("HEY-471: a dialog that clears before its deadline leaves the same agent, and the next gets a new deadline", async () => {
  const made = await blockedOn(blocking("2:00"));
  await made.passAt(0);
  made.show("");
  made.status.set(herdrName(KEY), "working");
  await made.passAt(130);
  made.status.set(herdrName(KEY), "blocked");
  made.show(blocking("2:00"));
  await made.passAt(160);
  await made.passAt(200);
  assert.deepEqual(made.state(), ["w1", undefined, false]);
  assert.deepEqual(made.keys(), []);
});

test("HEY-471: the dialog that follows a held one, with no notice, is not held", async () => {
  const made = await blockedOn(blocking("2:00"));
  await made.passAt(0);
  made.show(ASK_USER);
  await made.passAt(30);
  assert.deepEqual(made.run().fallbacks, RESTARTED);
});

test("HEY-471: a run with its one restart spent is not marked waiting until the deadline, then is", async () => {
  const made = await blockedOn(blocking("2:00"));
  made.store.set(replace(made.store.get(), KEY, (entry) => ({ ...entry, fallbacks: RESTARTED })));
  await made.passAt(0);
  await made.passAt(179);
  assert.equal(made.run().waiting, undefined);
  await made.passAt(180);
  assert.equal(made.run().waiting, true);
  assert.deepEqual(made.keys(), []);
});

test("HEY-471: a talk session is marked waiting at once", async () => {
  const made = await blockedOn(blocking("2:00"));
  made.store.set(replace(made.store.get(), KEY, (entry) => ({ ...entry, talk: true })));
  await made.passAt(0);
  assert.equal(made.run().waiting, true);
});

test("HEY-471: a notice whose time cannot be read counts as 2:00", async () => {
  const made = await blockedOn(blocking("a moment"));
  await made.passAt(0);
  await made.passAt(179);
  assert.deepEqual(made.state(), HELD);
  await made.passAt(180);
  assert.deepEqual(made.run().fallbacks, RESTARTED);
});

test("HEY-471: a notice in the output above the dialog does not hold it: restarted on the second pass", async () => {
  const made = await blockedOn(`${notice("2:00")}\n${ASK_USER}`);
  await made.passAt(0);
  await made.passAt(30);
  assert.deepEqual(made.run().fallbacks, RESTARTED);
});

test("HEY-471: a dialog with no notice is restarted on the second pass, as before", async () => {
  const made = await blockedOn(BOX("Go on?", "❯ 1. Yes", "  2. Pick another"));
  await made.passAt(0);
  assert.equal(made.run().fallbacks, undefined);
  await made.passAt(30);
  assert.deepEqual(made.run().fallbacks, RESTARTED);
});

test("HEY-471: a quick look holds such a dialog too, fixes the deadline, and counts no sighting", async () => {
  const made = await blockedOn(blocking("2:00"));
  made.store.set(replace(made.store.get(), KEY, (entry) => ({ ...entry, fallbacks: RESTARTED })));
  const context = newPoolContext(made.store, made.deps({}));
  const prompt = readSafetyPrompt(blocking("2:00"));
  assert.equal(isHeldForPass(context, made.run(), prompt), true);
  made.clock.now = START + 180_000;
  assert.equal(isHeldForPass(context, made.run(), prompt), false);
});

test("HEY-471: the board's log says once how long a held dialog is left", async () => {
  const made = await blockedOn(blocking("2:00"));
  const lines = await boardLogOf(async () => {
    await made.passAt(0);
    await made.passAt(30);
  });
  const left = lines.filter((line) => line.includes("left to do so until"));
  assert.equal(left.length, 1);
  assert.ok(left[0].includes(new Date(START + 180_000).toISOString()), left[0]);
});

test("HEY-471: the time named is read across a narrow pane's wrap, and the first line is the question, not the notice", () => {
  const wrapped = blocking("1:33").replace("will automatically block this request in ", "will automatically\nblock this request in\n");
  const prompt = readSafetyPrompt(wrapped);
  assert.equal(prompt?.kind === "unrecognised" && prompt.blocksInMs, 93_000);
  assert.equal(prompt?.firstLine, "Which database should the migration use?");
});
