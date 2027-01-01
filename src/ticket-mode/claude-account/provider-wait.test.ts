/** HEY-640: a run whose turn the model provider did not answer waits and is told to carry on, on the fixture instance's clock; every other stopped run is judged as before. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { providerNote } from "../board-view/pull-status-and-notes/run-notes.ts";
import { cardNoteLines } from "../board-view/run-view/card-note.ts";
import { type FixtureInstance, fixtureInstance } from "../fault-injection/fixture-instance.ts";
import { shownReason } from "../fault-injection/stuck-runs.ts";
import { herdrName } from "../pool/pool.ts";
import { markResumed } from "../queue/queue-transitions.ts";
import { listEntry } from "../queue-view/queue-view.ts";
import { PROVIDER_BACK_PROMPT, PROVIDER_WAITS_MS } from "./provider-wait.ts";

const KEY = "FIX-1";
const MINUTE = 60_000;
const PASS = 30_000;

/** One run at work, whose worker's turn then fails with `failure` (the provider's overload by default). */
async function unansweredRun(failure?: Parameters<FixtureInstance["modelFails"]>[1]): Promise<FixtureInstance> {
  const fixture = fixtureInstance({ keys: [KEY] });
  await fixture.pass();
  fixture.working(KEY);
  await fixture.pass(PASS);
  fixture.modelFails(KEY, failure);
  await fixture.pass(PASS);
  return fixture;
}

const entryOf = (fixture: FixtureInstance) => present(fixture.entry(KEY), "the run");
const noteOf = (fixture: FixtureInstance) => providerNote(entryOf(fixture));
const cardOf = (fixture: FixtureInstance) => shownReason(entryOf(fixture), fixture.queue().entries, fixture.now());
const replaced = (fixture: FixtureInstance) => (fixture.queue().runLog?.[KEY] ?? []).some((event) => event.kind === "requeued");
const toldTimes = (fixture: FixtureInstance) => fixture.herdr.prompts.get(entryOf(fixture).pane ?? "")?.filter((prompt) => prompt === PROVIDER_BACK_PROMPT).length ?? 0;

/**
 * One pass, adding to `toldAt` the minutes since `held` when it told the run to carry on.
 * @param fixture the fixture instance
 * @param held when the run was first held
 * @param toldAt the minutes each telling came at
 */
async function passNoting(fixture: FixtureInstance, held: number, toldAt: number[]): Promise<void> {
  const before = toldTimes(fixture);
  await fixture.pass(PASS);
  if (!replaced(fixture) && toldTimes(fixture) > before) toldAt.push((fixture.now() - held) / MINUTE);
}

async function passUntil(fixture: FixtureInstance, at: number): Promise<void> {
  while (fixture.now() < at) await fixture.pass(PASS);
}

test("HEY-640: a run the provider did not answer keeps its agent, says so on its card, and is told to carry on after a minute, not before", async () => {
  using fixture = await unansweredRun();
  const held = fixture.now();
  assert.equal(replaced(fixture), false);
  assert.deepEqual([entryOf(fixture).phase, entryOf(fixture).pane], ["running", "w1:p1"]);
  assert.equal(cardOf(fixture), "Waiting for the model provider: the worker is told to carry on after a wait");
  const listed = listEntry(entryOf(fixture));
  assert.ok(cardNoteLines(listed, { queue: { entries: [listed] }, publisher: undefined }, null).includes("Waiting for the model provider: the worker is told to carry on after a wait"));
  await passUntil(fixture, held + MINUTE - PASS);
  assert.equal(toldTimes(fixture), 0);
  await fixture.pass(PASS);
  assert.equal(toldTimes(fixture), 1);
  assert.match(cardOf(fixture) ?? "", /after a wait, 1 so far, the last at \d\d:\d\dZ$/);
});

test("HEY-640: the waits grow, and once the last is used the run is judged as any stopped run is", async () => {
  using fixture = await unansweredRun();
  const toldAt: number[] = [];
  const held = fixture.now();
  while (!replaced(fixture) && fixture.now() < held + 8 * 60 * MINUTE) await passNoting(fixture, held, toldAt);
  assert.deepEqual(toldAt, [1, 6, 21, 51, 111, 171, 231]);
  assert.equal(PROVIDER_WAITS_MS.length, 7);
  assert.equal((fixture.now() - held) / MINUTE, 291, "the run had as long as the last wait to answer the last telling");
  assert.equal(noteOf(fixture), null, "the fresh agent's card says nothing of the old wait");
  assert.equal(entryOf(fixture).providerWait, undefined, "and the run queued again keeps none of it");
});

test("HEY-640: the model's reply ends the wait, and the board's own prompt does not", async () => {
  using fixture = await unansweredRun();
  await passUntil(fixture, fixture.now() + 2 * MINUTE);
  fixture.working(KEY);
  await fixture.pass(PASS);
  assert.equal(entryOf(fixture).providerWait?.tries, 1, "the prompt alone is no answer");
  fixture.modelAnswers(KEY);
  await fixture.pass(PASS);
  assert.equal(entryOf(fixture).providerWait, undefined);
});

test("HEY-640: a run that wrote `working` before the provider stopped answering is held too", async () => {
  using fixture = fixtureInstance({ keys: [KEY] });
  await fixture.pass();
  fixture.working(KEY);
  await fixture.pass(PASS);
  fixture.finish(KEY, { kind: "working", reason: "a long build" });
  fixture.modelFails(KEY);
  await passUntil(fixture, fixture.now() + 2 * MINUTE);
  assert.equal(toldTimes(fixture), 1);
});

test("HEY-640: a card says nothing of an earlier agent's wait, or of a run that has ended", async () => {
  using fixture = await unansweredRun();
  const entry = entryOf(fixture);
  assert.equal(providerNote({ ...listEntry(entry), startedAt: fixture.now() + 1 }), null);
  assert.equal(providerNote({ ...listEntry(entry), phase: "finished" }), null);
});

test("HEY-640: a refused request is not the provider's silence: the run is judged as before, with one fresh agent", async () => {
  using fixture = await unansweredRun({ text: "API Error: 400 prompt is too long", error: "invalid_request", apiErrorStatus: 400 });
  assert.equal(replaced(fixture), true);
  assert.equal(entryOf(fixture).providerWait, undefined);
});

test("HEY-640: a run herdr still reads idle just after the board's prompt is held on, not ended as stopped", async () => {
  using fixture = await unansweredRun();
  await passUntil(fixture, fixture.now() + 2 * MINUTE);
  fixture.working(KEY);
  fixture.herdr.status.set(herdrName(KEY), "idle");
  await passUntil(fixture, fixture.now() + MINUTE);
  assert.equal(replaced(fixture), false);
  assert.equal(entryOf(fixture).providerWait?.tries, 1);
});

test("HEY-640: a run herdr's restart interrupted is not also told to carry on after the provider in that pass", async () => {
  using fixture = await unansweredRun();
  fixture.killHerdr();
  await passUntil(fixture, fixture.now() + 2 * MINUTE);
  fixture.restartHerdr();
  await fixture.pass(PASS);
  const prompts = fixture.herdr.prompts.values().toArray().flat();
  assert.equal(entryOf(fixture).pane, "w2:p1", "the restart reached the run in that pass");
  assert.equal(prompts.includes(PROVIDER_BACK_PROMPT), false);
});

test("HEY-640: a parked run a person answers is not still waiting for the provider", async () => {
  using fixture = await unansweredRun();
  fixture.modelAnswers(KEY);
  fixture.finish(KEY, { kind: "needs-human", reason: "a question" });
  await fixture.pass(PASS);
  assert.equal(markResumed(fixture.queue(), KEY).entries[0]?.providerWait, undefined);
  assert.equal(markResumed(fixture.queue(), KEY).entries[0]?.phase, "running");
});

/** One run at work whose turn has failed and that the board has not read since. */
async function failedUnread(): Promise<FixtureInstance> {
  const fixture = fixtureInstance({ keys: [KEY] });
  await fixture.pass();
  fixture.working(KEY);
  await fixture.pass(PASS);
  fixture.modelFails(KEY);
  return fixture;
}

test("HEY-640: a talk session is a person's, and is not held for the provider", async () => {
  using fixture = await failedUnread();
  Object.assign(entryOf(fixture), { talk: true });
  await fixture.pass(PASS);
  assert.equal(entryOf(fixture).providerWait, undefined);
});

test("HEY-640: a failed turn from before the run started was an earlier agent's, and holds nothing", async () => {
  using fixture = await failedUnread();
  Object.assign(entryOf(fixture), { startedAt: fixture.now() + 1 });
  await fixture.pass(PASS);
  assert.equal(entryOf(fixture).providerWait, undefined);
});

test("HEY-640: a held run whose agent reads working is not prompted", async () => {
  using fixture = await unansweredRun();
  fixture.herdr.status.set(herdrName(KEY), "working");
  await passUntil(fixture, fixture.now() + 2 * MINUTE);
  assert.equal(toldTimes(fixture), 0);
});
