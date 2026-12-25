// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the poller over stub seams and a clock a test sets
import { test } from "node:test";
import assert from "node:assert/strict";
import type { WorkingNote } from "../queue/queue-entries-and-outcomes.ts";
import type { WaitSeams } from "./wait-read.types.ts";
import { POLL_EVERY_MS, UNREADABLE_SAID_AFTER, judgedWait, pollWhenDue } from "./wait-watch.ts";
import type { WaitPolls } from "./wait-watch.types.ts";
import type { BrokenWhen, ReleaseAction } from "./wait-watch.types.ts";

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const note = (over: Partial<WorkingNote> = {}): WorkingNote => ({ reason: "r", at: 1000, waits: [{ kind: "fleetJob", id: "fj-1" }, { kind: "fleetJob", id: "fj-2" }], ...over });

/**
 * Seams whose fleet status answers per job, counting each ask.
 * @param states the fleet state each job id answers with
 */
function seams(states: Record<string, string>) {
  const asked: string[] = [];
  const stubs: WaitSeams = { codeHost: {} as WaitSeams["codeHost"], source: {}, fleetJobStatus: async (id) => { asked.push(id); return JSON.stringify({ state: states[id] }); } };
  return { stubs, asked };
}

test("A11-245: one read per unfinished item a minute; a finished item is not read again; the reading is there for a later call", async () => {
  const polls: WaitPolls = new Map();
  let clock = 0;
  const { stubs, asked } = seams({ "fj-1": "done", "fj-2": "running" });
  pollWhenDue(polls, "t-1", { note: note(), clock: () => clock, seams: stubs });
  assert.equal(judgedWait(polls, "t-1", note()), null, "the read runs off the call: nothing is judged until it completes");
  await flush();
  assert.equal(judgedWait(polls, "t-1", note())?.verdict.outcome, "pending");
  assert.deepEqual(asked, ["fj-1", "fj-2"]);
  clock += POLL_EVERY_MS - 1;
  pollWhenDue(polls, "t-1", { note: note(), clock: () => clock, seams: stubs });
  await flush();
  assert.equal(asked.length, 2, "inside a minute: no read");
  clock += 1;
  pollWhenDue(polls, "t-1", { note: note(), clock: () => clock, seams: stubs });
  await flush();
  assert.deepEqual(asked.slice(2), ["fj-2"], "a minute on: only the unfinished item is read");
  assert.equal(judgedWait(polls, "t-1", note())?.readAt, POLL_EVERY_MS, "the reading says when its read began");
});

test("A11-245: a read under way is not started twice, and a reading belongs to the note it was taken for", async () => {
  const polls: WaitPolls = new Map();
  let release: ReleaseAction = () => undefined;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const asked: string[] = [];
  const stubs: WaitSeams = { codeHost: {} as WaitSeams["codeHost"], source: {}, fleetJobStatus: async (id) => { asked.push(id); await held; return JSON.stringify({ state: "done" }); } };
  const one = note({ waits: [{ kind: "fleetJob", id: "fj-1" }] });
  pollWhenDue(polls, "t-1", { note: one, clock: () => 0, seams: stubs });
  pollWhenDue(polls, "t-1", { note: one, clock: () => 10 * POLL_EVERY_MS, seams: stubs });
  assert.deepEqual(asked, ["fj-1"], "the first read is still under way: a second is not started");
  release();
  await flush();
  assert.equal(judgedWait(polls, "t-1", one)?.verdict.outcome, "finished");
  assert.equal(judgedWait(polls, "t-1", note({ at: 2000 })), null, "a newer note has no reading yet");
});

test("A11-245: nothing is read for a note with no declared wait, one already woken, a repeat already stalled, or a wake herdr keeps refusing, and what was held is dropped", async () => {
  const polls: WaitPolls = new Map();
  const { stubs, asked } = seams({ "fj-1": "running", "fj-2": "running" });
  for (const over of [{ woke: { at: 1, why: "finished" as const } }, { repeat: true as const, stalled: true, woke: { at: 1, why: "finished" as const } }, { wakeTries: 3 }]) pollWhenDue(polls, "t-1", { note: note(over), clock: () => 0, seams: stubs });
  assert.deepEqual(asked, []);
  pollWhenDue(polls, "t-9", { note: note({ repeat: true, woke: { at: 1, why: "finished" } }), clock: () => 0, seams: stubs });
  await flush();
  assert.equal(asked.length, 2, "a repeat not yet judged is read, once, to see whether what it declares is over");
  pollWhenDue(polls, "t-1", { note: note(), clock: () => 0, seams: stubs });
  await flush();
  assert.ok(polls.has("t-1"));
  pollWhenDue(polls, "t-1", { note: { reason: "r", at: 1000 }, clock: () => 0, seams: stubs });
  assert.equal(polls.has("t-1"), false, "a run that no longer declares a wait holds no reading");
});

test("HEY-187: an item unreadable three reads in a row is said once, a read that works starts the count again, and a throwing log loses nothing", async () => {
  const polls: WaitPolls = new Map();
  let clock = 0;
  let isBroken = true;
  const stubs: WaitSeams = { codeHost: {} as WaitSeams["codeHost"], source: {}, fleetJobStatus: async (id) => { if (isBroken) throw new Error(`spawn fleet ENOENT for ${id}`); return JSON.stringify({ state: "running" }); } };
  const one = note({ waits: [{ kind: "fleetJob", id: "fj-1" }] });
  const said: string[] = [];
  const read = async () => { pollWhenDue(polls, "t-1", { note: one, clock: () => clock, seams: stubs, say: (wait, why) => said.push(`${wait.kind}: ${why}`) }); await flush(); clock += POLL_EVERY_MS; };
  for (let reads = 1; reads < UNREADABLE_SAID_AFTER; reads += 1) await read();
  assert.deepEqual(said, [], "two in a row: not said");
  await read();
  assert.deepEqual(said, ["fleetJob: spawn fleet ENOENT for fj-1"], "the third says it, with why");
  for (let reads = 0; reads < 5; reads += 1) await read();
  assert.equal(said.length, 1, "said once for the note, however long it stays unreadable");
  isBroken = false;
  await read();
  assert.equal(judgedWait(polls, "t-1", one)?.verdict.outcome, "pending", "a read that works is pending, as before");
  const quiet = new Map<string, number>();
  const again = async (when: BrokenWhen) => { isBroken = when(); pollWhenDue(polls, "t-2", { note: one, clock: () => clock, seams: stubs, say: () => { quiet.set("said", (quiet.get("said") ?? 0) + 1); throw new Error("the log is closed"); } }); await flush(); clock += POLL_EVERY_MS; };
  await again(() => true);
  await again(() => false);
  await again(() => true);
  await again(() => true);
  assert.equal(quiet.get("said") ?? 0, 0, "a read that worked between them starts the count again: two and two is not three in a row");
  await again(() => true);
  assert.equal(quiet.get("said"), 1, "three in a row after it says");
  assert.equal(judgedWait(polls, "t-2", one)?.verdict.outcome, "pending", "the log that throws does not lose the reading");
});
