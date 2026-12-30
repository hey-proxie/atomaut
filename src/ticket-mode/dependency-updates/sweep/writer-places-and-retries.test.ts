import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { leaveOutcome } from "../../pool/fixtures/tracker-and-writer-fixture.test.support.ts";
import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { emptyQueue, queueWriter } from "../../queue-store/queue.ts";
import type { TicketSettings } from "../../settings/index.types.ts";
import { writerDirectory } from "../../ticket-source/ticket-paths.ts";
import { boardDependencySweep, DEPENDENCY_TICKETS_FILE } from "../board.ts";
import { loadState } from "../filed.ts";
import { MAX_ATTEMPTS, RETRY_MS, SLOW_RETRY_MS } from "../sweep.ts";
import { board } from "./board-fixture.ts";

test("A11-255: a writer that is off, or full, records no request, so a later sweep asks", async () => {
  const off = board({ writer: "off" });
  off.major();
  await off.sweep();
  assert.equal(off.writers().length, 0);
  assert.equal(existsSync(off.statePath), false, "no request recorded");
  assert.ok(off.logs.some((line) => /names no tickets\.writer/.test(line)));

  const full = board();
  for (let at = 0; at < 2; at += 1) full.store.set(queueWriter(full.store.get(), { id: `busy${at}`, request: "x", mode: "quick", placement: "auto", form: {}, model: "opus", effort: "high" }, 1));
  full.major();
  await full.sweep();
  assert.equal(existsSync(full.statePath), false, "no request recorded");
  assert.ok(full.logs.some((line) => /2 new-ticket requests are unfinished, so the sweep leaves the last place for a person/.test(line)));
  full.store.set({ ...full.store.get(), writers: present(full.store.get().writers, "the writer list of the full store").slice(1) });
  await full.sweep();
  assert.equal(full.writers().length, 2, "a place is free: the next sweep asks");
  assert.ok(Object.hasOwn(full.state().tickets, "o/r:@x/y@2"));
});

test("A11-255: the writer queue is asked in turn: the sweep leaves a place for a person, so a third major waits, and majors in one sweep get distinct runs", async () => {
  const rig = board();
  for (let at = 1; at <= 4; at += 1) rig.major({ number: at, title: `deps: bump pkg${at} from 1.0.0 to 2.0.0`, body: "", headRefName: `dependabot/npm_and_yarn/pkg${at}-2.0.0` });
  await rig.sweep();
  assert.equal(rig.writers().length, 2, "two of the three places; the last is a person's");
  assert.equal(new Set(rig.writers().map(({ id }) => id)).size, 2, "distinct ids even within a millisecond");
  assert.equal(Object.keys(rig.state().tickets).length, 2, "the rest are recorded nowhere");
});

async function assertRetriedAnHourOn(rig: ReturnType<typeof board>, attempt: number): Promise<void> {
  rig.finish(attempt - 1, [], "the run stopped");
  await rig.sweep();
  assert.equal(rig.state().tickets["o/r:@x/y@2"].state, "failed");
  await rig.sweep();
  assert.equal(rig.writers().length, attempt, "not asked again at once");
  rig.advance(RETRY_MS);
  await rig.sweep();
  assert.equal(rig.writers().length, attempt < MAX_ATTEMPTS ? attempt + 1 : attempt, attempt < MAX_ATTEMPTS ? "asked again an hour on" : "not asked again an hour after the third run");
}

test("A11-255, A11-462: a run that made no ticket is asked again after an hour, up to three runs, and then once a day", async () => {
  const rig = board();
  rig.major();
  await rig.sweep();
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) await assertRetriedAnHourOn(rig, attempt);
  rig.advance(SLOW_RETRY_MS);
  await rig.sweep();
  assert.equal(rig.writers().length, MAX_ATTEMPTS + 1, "after the third run it is asked again a day on, with no person left to look");
});

test("A11-255: a run the board no longer holds takes its request back, so the next sweep asks again", async () => {
  const rig = board();
  rig.major();
  await rig.sweep();
  rig.store.set({ ...rig.store.get(), writers: [] });
  await rig.sweep();
  assert.equal(rig.writers().length, 1);
  assert.ok(rig.logs.some((line) => /is not on the board, so the next sweep asks again/.test(line)));
});

/** The first writer run of `rig`, ended with nothing to file, naming `tickets`. */
function findsNothing(rig: ReturnType<typeof board>, tickets: readonly string[]): void {
  rig.finish(0, []);
  rig.store.set({ ...rig.store.get(), writers: rig.writers().map((run) => ({ ...run, nothingToFile: { reason: "fixed already", tickets } })) });
}

test("HEY-555: a request with nothing to file that names a ticket is recorded as filed with it, and is not queued", async () => {
  const rig = board();
  rig.major();
  await rig.sweep();
  findsNothing(rig, ["HEY-416"]);
  await rig.sweep();
  await rig.sweep();
  assert.deepEqual(rig.state().tickets["o/r:@x/y@2"], { state: "filed", ticket: "HEY-416", queue: false, queued: false });
  assert.deepEqual([rig.queued, rig.writers().length], [[], 1]);
});

test("HEY-555: a request with nothing to file and no ticket is not asked again within a day, even on a new release", async () => {
  const rig = board();
  rig.major();
  await rig.sweep();
  findsNothing(rig, []);
  await rig.sweep();
  rig.moveTo("v2.0.0");
  rig.advance(SLOW_RETRY_MS - 1);
  await rig.sweep();
  assert.equal(rig.writers().length, 1);
  rig.advance(1);
  await rig.sweep();
  assert.equal(rig.writers().length, 2);
});

test("HEY-555: a run that found nothing to file and was cleared off the board before the sweep read it is not asked again", async () => {
  const rig = board({ foundNothing: async () => ({ reason: "fixed already", tickets: [] }) });
  rig.major();
  await rig.sweep();
  rig.store.set({ ...rig.store.get(), writers: [] });
  await rig.sweep();
  await rig.sweep();
  const entry = rig.state().tickets["o/r:@x/y@2"];
  assert.deepEqual([entry.state, entry.state === "failed" && entry.declined, rig.writers().length], ["failed", true, 0]);
});

test("HEY-555: a saved entry says it was declined with true or false, and anything else is not read as a record", () => {
  const path = join(temporaryDirectory("declined-"), "state.json");
  const written = (declined: unknown) => writeFileSync(path, JSON.stringify({ tickets: { key: { state: "failed", declined } }, reruns: {} }));
  written(true);
  assert.equal(Object.keys(loadState(path).tickets).length, 1);
  written("yes");
  assert.throws(() => loadState(path), /is not a dependency ticket record/);
});

test("HEY-555: the board's own sweep reads from a cleared run's folder that it found nothing to file, and does not ask again", async () => {
  const stateDirectory = temporaryDirectory("cleared-run-");
  let queue: Queue = { ...emptyQueue(2), paused: false };
  const settings = { clones: {}, stateDir: stateDirectory, writer: { model: "opus", effort: "high" }, dependencyEpic: "A11-251", toolRepository: "o/r" } as unknown as TicketSettings;
  const sweep = boardDependencySweep({
    settings, source: { read: async (key: string) => ({ key, title: key, team: "A11" }) } as never, codeHost: createFakeCodeHost("fake-worker"),
    store: { get: () => queue, set: (next) => { queue = next; } }, queuePath: join(stateDirectory, "queue.json"), repositories: () => [],
    choice: () => ({ model: "sonnet", effort: "medium" }), queueTickets: () => {}, wake: () => {}, now: () => 1,
    moreRequests: () => [{ key: "asked", repository: null, request: () => "fix it" }],
  });
  await sweep();
  const { id } = present(queue.writers?.[0], "the run the sweep asked for");
  mkdirSync(writerDirectory(settings, id), { recursive: true });
  leaveOutcome(writerDirectory(settings, id), { kind: "nothing-to-file", reason: "fixed already" });
  queue = { ...queue, writers: [] };
  await sweep();
  const entry = loadState(join(stateDirectory, DEPENDENCY_TICKETS_FILE)).tickets.asked;
  assert.deepEqual([entry.state, entry.state === "failed" && entry.declined, queue.writers], ["failed", true, []]);
});
