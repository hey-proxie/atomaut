/**
 * HEY-555: a writer that finds nothing to file ends its request and does not fail it, and the ticket whose run asked is told why.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { failedRequestItems } from "../../mcp/attention/failed-requests.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { afterMergeChecksPath, loadChecks, saveChecks } from "../after-merge/store.ts";
import { agentIs } from "../pool/fixtures/run-setup-fixture.test.support.ts";
import { source } from "../pool/fixtures/run-setup-fixture/default-tracker.test.support.ts";
import { leaveOutcome, recordFiled, WRITER, writerSettled, writing } from "../pool/fixtures/tracker-and-writer-fixture.test.support.ts";
import { filingTracker, ticketOf } from "../pool/fixtures/tracker-and-writer-fixture/board-trackers.test.support.ts";
import { herdrName } from "../pool/pool.ts";
import { writerStatus } from "../queue/queue-entries-and-outcomes.ts";
import { logOf } from "../queue/run-log.ts";
import { stopWriter, writerOf } from "../queue-store/queue.ts";
import { writerDirectory } from "../ticket-source/ticket-paths.ts";
import type { Hearing, RunNamed, Said, Told, Tracked, Work } from "./nothing-to-file.test.types.ts";
import { nothingFoundIn } from "./nothing-to-file.ts";

const REASON = "already fixed on main, by HEY-416\nran the test: it passes";
const NOTHING = { kind: "nothing-to-file", reason: REASON, tickets: ["NBF-7"] };

/**
 * A run ended, with what the board logged and commented.
 * @param told how it ends
 * @param told.request the fields of the request
 * @param told.outcome what the run writes
 * @param told.refusal what its comment is refused with
 * @param told.prepare what is put on the board before it starts
 */
async function ended({ request = {}, outcome = NOTHING, refusal, prepare }: Told = {}) {
  const said: Said[] = [];
  const fixture = writing({ request, tracker: tracker({ said, refusal }), tickets: WRITER });
  prepare?.(fixture);
  const lines = await logged(() => runEnds(fixture, outcome));
  const events = (key: string) => logOf(fixture.store.get(), key).filter(({ kind }) => kind === "request-ended");
  return { ...fixture, said, lines, events };
}

/**
 * A tracker that holds NBF-7, fails to read NBF-8, holds no other, and records each comment.
 * @param tracked where comments go
 * @param tracked.said where each comment is recorded
 * @param tracked.refusal what a comment is refused with, when one is
 */
function tracker({ said, refusal }: Tracked): TicketSource {
  return { ...source,
    read: async (key) => {
      if (key === "NBF-8") throw new Error("the tracker is down");
      return key === "NBF-7" ? ticketOf(key) : null;
    },
    comment: async (key, body) => {
      if (refusal !== undefined) throw new Error(refusal);
      said.push({ key, body });
    } };
}

/** The run `id` of `fixture` writes `outcome` and goes idle. */
async function runEnds(fixture: ReturnType<typeof writing>, outcome: Record<string, unknown>, { id = "w1" }: RunNamed = {}): Promise<void> {
  const directory = writerDirectory(fixture.settings, id);
  await fixture.pool.tick();
  leaveOutcome(directory, outcome);
  await agentIs(fixture, herdrName(`writer-${id}`), "working");
  await agentIs(fixture, herdrName(`writer-${id}`), "idle");
  await writerSettled();
}

/** The lines the board logs while `work` runs. */
async function logged(work: Work): Promise<string[]> {
  const lines: string[] = [];
  const write = process.stderr.write;
  const capture = ((line: string) => (lines.push(line), true)) as typeof process.stderr.write;
  await heard({ capture, write, work });
  return lines;
}

/**
 * Run the work with what the board logs going to `capture`, and put `write` back.
 * @param hearing where the lines go, what is put back and what runs
 * @param hearing.capture takes each line
 * @param hearing.write the stream's own write
 * @param hearing.work what runs
 */
async function heard({ capture, write, work }: Hearing): Promise<void> {
  try {
    process.stderr.write = capture;
    await work();
  } finally {
    process.stderr.write = write;
  }
}

const retryOf = (fixture: ReturnType<typeof writing>) => writerOf(fixture.store.get(), "w1-retry");

test("HEY-555: a run that found nothing to file is done: no failure, no retry, nothing in Needs you and no failure line", async () => {
  const world = await ended({ request: { queueAfter: { agent: "claude" } } });
  const run = world.run();
  assert.deepEqual([writerStatus(run), run.failure, run.tickets, run.afterWriting], ["done", undefined, [], { queued: 0 }]);
  assert.deepEqual(run.nothingToFile, { reason: REASON, tickets: ["NBF-7"] });
  assert.equal(retryOf(world), undefined);
  assert.deepEqual(failedRequestItems(world.store.get()), []);
  assert.deepEqual(world.lines.filter((line) => line.includes("new-ticket-run-failed")), []);
  assert.equal(world.lines.filter((line) => line.includes("new-ticket run w1 filed nothing: already fixed on main, by HEY-416 level=info")).length, 1, world.lines.join(""));
});

test("HEY-555: the same run ending needs-human is failed, queued again once, logged, and its failed retry is listed", async () => {
  const world = await ended({ outcome: { kind: "needs-human", reason: "no team" } });
  assert.equal(world.run().failure, "no team");
  assert.equal(present(retryOf(world), "the retry").retryOf?.id, "w1");
  assert.equal(world.lines.filter((line) => line.includes("error=new-ticket-run-failed")).length, 1, world.lines.join(""));
  await runEnds(world, { kind: "needs-human", reason: "no team" }, { id: "w1-retry" });
  assert.equal(retryOf(world)?.failure, "no team");
  assert.equal(failedRequestItems(world.store.get()).length, 1);
});

test("HEY-555: the ticket whose run asked gets the reason in its run log and in one comment", async () => {
  const world = await ended({ request: { agent: "NBF-2" } });
  assert.deepEqual(world.events("NBF-2").map(({ at: _at, ...event }) => event), [{ kind: "request-ended", request: "w1", reason: REASON, tickets: ["NBF-7"] }]);
  assert.deepEqual(world.said, [{ key: "NBF-2", body: `The ticket this run asked for was not filed: there is nothing to file.\n\n${REASON}\n\nExisting: NBF-7\n\nThe request: Show the requests a person made` }]);
});

test("HEY-555: a retry of a run that crashed keeps who asked, and tells that ticket", async () => {
  const world = await ended({ request: { agent: "NBF-2" }, outcome: { kind: "needs-human", reason: "it crashed" } });
  assert.equal(present(retryOf(world), "the retry").agent, "NBF-2");
  await runEnds(world, { ...NOTHING, tickets: [] }, { id: "w1-retry" });
  assert.deepEqual(world.said.map(({ key }) => key), ["NBF-2"]);
  assert.doesNotMatch(world.said[0].body, /Existing:/);
});

test("HEY-555: a board request about a check tells the check's ticket, and the check goes back to a verifier run", async () => {
  const check = { id: "NBF-3#1", key: "NBF-3", url: null, line: "It holds.", owner: null, runner: "ticket", listedAt: 1, state: "open", work: { title: "Make it", from: "plan", request: "w1" } } as const;
  const world = await ended({ request: { agent: "board" }, outcome: { ...NOTHING, tickets: [] }, prepare: (fixture) => {
    mkdirSync(dirname(afterMergeChecksPath(fixture.settings.stateDir)), { recursive: true });
    const other = { ...check, id: "NBF-5#1", key: "NBF-5", work: { ...check.work, request: "w9" } };
    saveChecks(afterMergeChecksPath(fixture.settings.stateDir), { checks: { [check.id]: check, [other.id]: other } });
  } });
  assert.deepEqual(world.said.map(({ key }) => key), ["NBF-3"]);
  const after = loadChecks(afterMergeChecksPath(world.settings.stateDir)).checks[check.id];
  assert.deepEqual([after.runner, after.work?.nothingToFile], ["agent", REASON]);
});

testEach("HEY-555: a request no ticket's run made is told to nobody", [{ name: "a person's", agent: undefined }, { name: "mcp's", agent: "mcp" }], async ({ agent }) => {
  const world = await ended({ request: { agent } });
  assert.deepEqual([world.said, Object.values(world.store.get().runLog ?? {}).flat().filter(({ kind }) => kind === "request-ended")], [[], []]);
  assert.equal(writerStatus(world.run()), "done");
});

test("HEY-555: a refused comment is logged and leaves the run ended", async () => {
  const world = await ended({ request: { agent: "NBF-2" }, refusal: "Access denied" });
  assert.equal(writerStatus(world.run()), "done");
  assert.ok(world.lines.some((line) => line.includes("NBF-2: the comment that w1 found nothing to file could not be posted: Access denied")), world.lines.join(""));
});

test("HEY-555: a tracker that cannot post a comment is said to, and the run log still has the reason", async () => {
  const request: Record<string, unknown> = { agent: "NBF-2" };
  const world = writing({ request, tickets: WRITER, tracker: filingTracker() });
  const lines = await logged(() => runEnds(world, { ...NOTHING, tickets: [] }));
  assert.ok(lines.some((line) => line.includes("NBF-2: this tracker cannot post a comment, so only the run log says that w1 found nothing to file")), lines.join(""));
  assert.equal(logOf(world.store.get(), "NBF-2").filter(({ kind }) => kind === "request-ended").length, 1);
});

test("HEY-555: After-merge checks that cannot be read tell nobody, and the run still ends", async () => {
  const world = await ended({ request: { agent: "board" }, prepare: (fixture) => {
    const path = afterMergeChecksPath(fixture.settings.stateDir);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "not a record");
  } });
  assert.deepEqual([writerStatus(world.run()), world.said], ["done", []]);
  assert.ok(world.lines.some((line) => line.includes("the tickets that asked for w1 could not be read")), world.lines.join(""));
  assert.ok(world.lines.some((line) => line.includes("the end of w1 could not be recorded on the After-merge checks")), world.lines.join(""));
});

test("HEY-555: a named ticket the tracker does not hold is left out and said; one it cannot be asked about is kept", async () => {
  const world = await ended({ outcome: { ...NOTHING, tickets: ["NBF-7", "NBF-8", "NBF-9"] } });
  assert.deepEqual(world.run().nothingToFile?.tickets, ["NBF-7", "NBF-8"]);
  assert.ok(world.lines.some((line) => line.includes("new-ticket run w1 names NBF-9, which the tracker does not hold")), world.lines.join(""));
});

test("HEY-555: a run stopped while its named tickets are read stays stopped", async () => {
  const world = writing({ tickets: WRITER, tracker: { ...filingTracker(), read: async () => {
    world.store.set(stopWriter(world.store.get(), "w1", { now: 5 }));
    return null;
  } } });
  await runEnds(world, NOTHING);
  assert.deepEqual([world.run().failure, world.run().nothingToFile], ["stopped on the board", undefined]);
});

testEach("HEY-555: a run that cannot end with nothing to file fails", [
  { name: "a grill of an existing ticket", request: { mode: "grill" as const, ticket: "NBF-7" }, filed: [], failure: "it grills NBF-7, and a grill of an existing ticket cannot end with nothing to file" },
  { name: "a run that created a ticket", request: {}, filed: ["NBF-4"], failure: "it says there is nothing to file, but it created NBF-4" },
], async ({ request, filed, failure }) => {
  const world = writing({ request, tickets: WRITER, tracker: tracker({ said: [] }) });
  await world.pool.tick();
  if (filed.length > 0) recordFiled(world.dir, filed);
  await runEnds(world, NOTHING);
  assert.deepEqual([world.run().failure, world.run().nothingToFile], [failure, undefined]);
});

test("HEY-555: the run's folder says what it found, and only for a run that ended with nothing to file", async () => {
  const directory = temporaryDirectory("nothing-found-");
  assert.equal(await nothingFoundIn(directory), null);
  leaveOutcome(directory, { kind: "needs-human", reason: "r" });
  assert.equal(await nothingFoundIn(directory), null);
  leaveOutcome(directory, NOTHING);
  assert.deepEqual(await nothingFoundIn(directory), { reason: REASON, tickets: ["NBF-7"] });
});
