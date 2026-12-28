/** The record of automatic answers (HEY-52): kept from each change of the queue, listed once by `GET /api/run-changes`, and marked when a person overrules one. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { runChangesRoute } from "../board-routes/run-changes-route.ts";
import type { RunChangesServed, StateReads } from "../board-routes/run-changes-route.types.ts";
import { decisionWritingRoute } from "../decisions/decision-writing-route.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { board, ticket } from "../server/board-fixture.ts";
import { personsDecisionLanded } from "./person-decision.ts";
import { keepingAutoAnswers, markOverruled, readAutoAnswers, recordPath } from "./record.ts";

const NOW = Date.UTC(2026, 11, 27, 12);
const MINUTE = 60_000;
const DAY = 86_400_000;
const PULL = { url: "https://github.com/o/r/pull/1", head: "abc" };

const answered = (at: number, more: object = {}) =>
  ({ question: "Which repository?", answer: "agent-org", confidence: 0.97, sources: [{ label: "the parent ticket K-9", url: "u" }], at, ...more });

const queueWith = (...entries: [string, object?][]): Queue =>
  ({ entries: entries.map(([key, autoAnswer]) => ({ ticket: { key }, phase: "running", ...(autoAnswer !== undefined && { autoAnswer }) })) }) as unknown as Queue;

const broken = (directory: string, text = "{ half"): void => {
  mkdirSync(dirname(recordPath(directory)), { recursive: true });
  writeFileSync(recordPath(directory), text);
};

test("an answer between two check-ins an hour apart is listed, though each asks for 20 minutes, and only once", () => {
  const { clock, store, read } = kept();
  assert.deepEqual(read().answers, []);
  clock.now = NOW + 5 * MINUTE;
  store.set(queueWith(["K-1", answered(clock.now, { pull: PULL })]));
  clock.now = NOW + 60 * MINUTE;
  const second = read();
  assert.equal(second.since, NOW);
  assert.deepEqual(second.answers.map(({ key, question, answer, confidence, sources, pull }) => ({ key, question, answer, confidence, sources, pull })),
    [{ key: "K-1", question: "Which repository?", answer: "agent-org", confidence: 0.97, sources: ["the parent ticket K-9"], pull: PULL }]);
  clock.now = NOW + 65 * MINUTE;
  assert.deepEqual(read().answers, []);
  assert.deepEqual(read(NOW).answers.map(({ key }) => key), ["K-1"]);
});

test("an answer given at the very time of a read is not listed again by the next", () => {
  const { clock, read } = kept(queueWith(["K-1", answered(NOW)]));
  assert.equal(read().answers.length, 1);
  clock.now = NOW + MINUTE;
  assert.deepEqual(read().answers, []);
});

test("a `since` asked for that is later than the last read does not skip what came between", () => {
  const { clock, store, read } = kept();
  read();
  clock.now = NOW + MINUTE;
  store.set(queueWith(["K-1", answered(clock.now)]));
  clock.now = NOW + 10 * MINUTE;
  assert.deepEqual(read(NOW + 5 * MINUTE).answers.map(({ key }) => key), ["K-1"]);
});

test("the record is `tickets/auto-answers.json` in the state directory", () => {
  assert.equal(recordPath("/state"), "/state/tickets/auto-answers.json");
});

test("an answer outlives its run, those the queue held when the board started included, for 30 days", () => {
  const { clock, said, store, read } = kept(queueWith(["K-1", answered(NOW)]));
  store.set(queueWith(["K-1"]));
  store.set(queueWith());
  assert.deepEqual(said, []);
  assert.deepEqual(read(NOW - MINUTE).answers.map(({ key }) => key), ["K-1"]);
  clock.now = NOW + 30 * DAY;
  assert.deepEqual(read(NOW - MINUTE).answers, []);
});

test("an answer kept 30 days is dropped from the file by the next one", () => {
  const { directory, clock, store } = kept(queueWith(["K-1", answered(NOW)]));
  clock.now = NOW + 31 * DAY;
  store.set(queueWith(["K-2", answered(clock.now)]));
  assert.doesNotMatch(readFileSync(recordPath(directory), "utf8"), /K-1/);
});

test("an overrule on the run is recorded in place of the answer, and stays when a later change of the queue does not say it", () => {
  const { directory, store, read } = kept(queueWith(["K-1", answered(NOW)]));
  store.set(queueWith(["K-1", answered(NOW, { overruledAt: NOW + 1 })]));
  store.set(queueWith(["K-1", answered(NOW)]));
  assert.deepEqual(read(NOW - MINUTE).answers.map(({ overruledAt }) => overruledAt), [NOW + 1]);
  markOverruled(directory, "K-1", { text: "Overrules the automatic answer.", now: NOW + 9 });
  assert.deepEqual(read(NOW - MINUTE).answers.map(({ overruledAt }) => overruledAt), [NOW + 1]);
});

test("an overrule from outside the queue marks the newest answer of that ticket alone, and none for a ticket with none", () => {
  const { directory, store, read } = kept(queueWith(["K-1", answered(NOW)], ["K-2", answered(NOW)]));
  store.set(queueWith(["K-1", answered(NOW + 1)], ["K-2", store.get().entries[1].autoAnswer]));
  markOverruled(directory, "K-2", { text: "Overrules the automatic answer: no.", now: NOW + 5 });
  markOverruled(directory, "K-3", { text: "Overrules the automatic answer: no.", now: NOW + 6 });
  assert.deepEqual(read(NOW - MINUTE).answers.map(({ key, at, overruledAt }) => [key, at, overruledAt]),
    [["K-1", NOW, undefined], ["K-2", NOW, NOW + 5], ["K-1", NOW + 1, undefined]]);
});

test("a change with no new answer does not read the record", () => {
  const { directory, said, store } = kept(queueWith(["K-1", answered(NOW)]));
  broken(directory);
  store.set(queueWith(["K-1", store.get().entries[0].autoAnswer]));
  assert.deepEqual(said, []);
});

test("an answer the store refuses to save is kept all the same, and the refusal is thrown on", () => {
  const directory = temporaryDirectory("auto-answers-refused-");
  const held = { queue: queueWith() };
  const refusing = keepingAutoAnswers({ get: () => held.queue, set: (next: Queue) => { held.queue = next; throw new Error("disk full"); } }, { stateDir: directory, now: () => NOW, say: () => {} });
  assert.throws(() => refusing.set(queueWith(["K-2", answered(NOW)])), /disk full/);
  assert.match(readFileSync(recordPath(directory), "utf8"), /K-2/);
});

testEach("a record that cannot be read is said, never written over, and fails the read", [{ name: "not JSON", text: "{ half", reason: /JSON/ }, { name: "no list", text: "{}", reason: /holds no list of answers/ }], ({ text, reason }) => {
  const { directory, said, store, read } = kept();
  broken(directory, text);
  store.set(queueWith(["K-1", answered(NOW)]));
  assert.match(said[0], /could not be recorded/);
  assert.match(said[0], reason);
  assert.equal(readFileSync(recordPath(directory), "utf8"), text);
  assert.throws(() => read());
});

const routeRead = (directory: string, queue: Queue): RunChangesServed & StateReads => {
  const query = new URLSearchParams({ since: String(NOW - MINUTE) });
  const reply = present(runChangesRoute({ now: () => NOW, queue: () => queue, stateDir: directory }, { method: "GET", path: "/api/run-changes", query }), "the reply of the run changes route");
  return reply[1] as RunChangesServed & StateReads;
};

testEach("the route says how each answer is overruled now", [
  { name: "a running run's own question", entries: [["K-1", answered(NOW)]] as [string, object?][], by: "answer" },
  { name: "a reviewer's ask", entries: [["K-1", answered(NOW, { pull: PULL })]] as [string, object?][], by: "decision" },
  { name: "a run that has left the board", entries: [] as [string, object?][], by: "decision" },
  { name: "a run that has answered a later question", entries: [["K-1", answered(NOW, { closedAt: NOW })]] as [string, object?][], by: "decision" },
  { name: "a run whose record holds a newer answer", entries: [["K-1", answered(NOW + 1)]] as [string, object?][], by: "decision" },
], ({ entries, by }) => {
  const { directory } = kept(queueWith(["K-1", answered(NOW)]));
  const { autoAnswers } = routeRead(directory, queueWith(...entries));
  assert.equal(present(autoAnswers, "the auto answers of the route read").since, NOW - MINUTE);
  const { answers } = present(autoAnswers, "the auto answers of the route read");
  assert.deepEqual(answers.map(({ key, answer, overruleBy }) => [key, answer, overruleBy]), [["K-1", "agent-org", by]]);
});

test("the route answers null for a record that cannot be read", () => {
  const { directory } = kept();
  broken(directory);
  assert.equal(routeRead(directory, queueWith()).autoAnswers, null);
});

/** The decision route over a run that has left the board, whose record holds one answer. */
function decided() {
  const stored = kept(queueWith(["HEY-2", answered(NOW)]));
  stored.store.set(queueWith());
  const source = createFakeTracker([ticket("HEY-2")]);
  const given = { source, now: () => NOW + MINUTE, store: stored.store, settings: { stateDir: stored.directory }, start: async () => {}, wake: () => {}, view: () => ({}) };
  const post = (text: unknown) => decisionWritingRoute(given, { verb: "decision", key: "HEY-2", body: { text } });
  const overruledAt = () => readAutoAnswers(stored.directory, { since: NOW - MINUTE, isAsked: true }, NOW).answers[0].overruledAt;
  return { ...stored, post, overruledAt };
}

test("a decision that overrules the automatic answer of a run that has left the board marks it", async () => {
  const { post, overruledAt } = decided();
  const [status] = await post("Overrules the automatic answer: use atomaut.");
  assert.deepEqual([status, overruledAt()], [200, NOW + MINUTE]);
});

test("marking an overrule keeps the time of the last read, so nothing is listed again", () => {
  const { directory, clock, read } = kept(queueWith(["K-1", answered(NOW)]));
  read();
  markOverruled(directory, "K-1", { text: "Overrules the automatic answer.", now: NOW + 5 });
  clock.now = NOW + 10 * MINUTE;
  assert.deepEqual(read().answers, []);
});

test("a record that cannot be kept is said in the board's log, and the board's queue takes the answer all the same", () => {
  const { store, dir } = board();
  broken(dir);
  const queue = store.get();
  store.set({ ...queue, entries: queueWith(["NBF-1", answered(7)]).entries });
  assert.equal(store.get().entries.length, 1);
});

test("an overrule that names an older answer's time marks that one, and leaves the newer", () => {
  const { directory, store, read } = kept(queueWith(["K-1", answered(NOW)]));
  store.set(queueWith(["K-1", answered(NOW + 1)]));
  markOverruled(directory, "K-1", { text: `Overrules the automatic answer of ${new Date(NOW).toISOString()}: no.`, now: NOW + 5 });
  assert.deepEqual(read(NOW - MINUTE).answers.map(({ overruledAt }) => overruledAt), [NOW + 5, undefined]);
});

testEach("the run's answer is marked by an overrule that names its time or none, and not by one that names another", [
  { name: "none", named: "", isMarked: true },
  { name: "its own", named: ` of ${new Date(NOW).toISOString()}`, isMarked: true },
  { name: "another", named: ` of ${new Date(NOW - 1).toISOString()}`, isMarked: false },
], ({ named, isMarked }) => {
  const queue = queueWith(["K-1", answered(NOW)]);
  const after = `## Decisions (Dana, 2026-12-27)\n\n* **Decision:** Overrules the automatic answer${named}: no.`;
  const next = personsDecisionLanded(queue, "K-1", { before: "Body.", after, now: NOW + 5 });
  assert.equal(present(next.entries[0].autoAnswer, "the auto answer of the first entry").overruledAt, isMarked ? NOW + 5 : undefined);
});

test("the first read opens at the default, and the route opens at an earlier `since` only when it is asked for", () => {
  const { directory, store } = kept();
  store.set(queueWith(["K-1", answered(NOW - 30 * MINUTE)]));
  const listedBy = (asked: Record<string, string>) => {
    const query = new URLSearchParams({ since: String(NOW - 60 * MINUTE), ...asked });
    const reply = present(runChangesRoute({ now: () => NOW, queue: () => queueWith(), stateDir: directory }, { method: "GET", path: "/api/run-changes", query }), "the reply to the asked run changes read");
    const { autoAnswers } = reply[1] as RunChangesServed & StateReads;
    return present(autoAnswers, "the auto answers of the listing route").answers.length;
  };
  assert.deepEqual([listedBy({}), listedBy({}), listedBy({ asked: "1" })], [1, 0, 1]);
});

testEach("another decision, and one that is not recorded, mark nothing", [{ name: "another decision", text: "Keep it.", status: 200 }, { name: "not text", text: 3, status: 400 }], async ({ text, status }) => {
  const { post, overruledAt } = decided();
  const [given] = await post(text);
  assert.deepEqual([given, overruledAt()], [status, undefined]);
});

test("a refused decision that overrules marks nothing", async () => {
  const { post, overruledAt } = decided();
  const [status] = await post(`Overrules the automatic answer: ${"a".repeat(4000)}`);
  assert.deepEqual([status, overruledAt()], [400, undefined]);
});

test("an overrule is recorded in the ticket although the record of answers cannot be read, and the board says so", async () => {
  const { directory, post } = decided();
  broken(directory);
  const lines: string[] = [];
  const { write } = process.stderr;
  process.stderr.write = ((line: string) => { lines.push(line); return true; }) as typeof write;
  const [status] = await post("Overrules the automatic answer: use atomaut.");
  process.stderr.write = write;
  const said = lines.join("");
  assert.equal(status, 200);
  assert.match(said, /HEY-2: its automatic answer could not be marked overruled/);
});

testEach("the board's own store keeps each answer its queue is given, by the board's clock or else the host's", [
  { name: "a clock given", extra: {}, at: 7 },
  { name: "no clock given", extra: { now: undefined }, at: Date.now() },
], ({ extra, at }) => {
  const { store, dir } = board({ extra });
  const queue = store.get();
  store.set({ ...queue, entries: queueWith(["NBF-1", answered(at)]).entries });
  assert.match(readFileSync(recordPath(dir), "utf8"), /"key":"NBF-1"/);
});

/** A store holding the queue `first` that keeps the record under a directory of its own, at a clock the test moves. */
function kept(first: Queue = queueWith()) {
  const directory = temporaryDirectory("auto-answers-");
  const clock = { now: NOW };
  const said: string[] = [];
  const held = { queue: first };
  const store = keepingAutoAnswers({ get: () => held.queue, set: (next: Queue) => { held.queue = next; } }, { stateDir: directory, now: () => clock.now, say: (line) => { said.push(line); } });
  const read = (since?: number) => readAutoAnswers(directory, { since: since ?? clock.now - 20 * MINUTE, isAsked: since !== undefined }, clock.now);
  return { directory, clock, said, store, read };
}
