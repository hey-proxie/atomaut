// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the code host is the fake, the writer queue is the real pure one in memory, the tracker is a stub and the state directory is temporary
import { test } from "node:test";
import assert from "node:assert/strict";
import { RETRY_MS } from "../sweep.ts";
import { withRefusal } from "../request.ts";
import { WRITER_REQUEST_CHARS } from "../../run-filing/writer-limits.ts";
import { board } from "./board-fixture.ts";

/** The bell character, which a refusal may carry from a log. */
const BELL = "\u{7}";

/**
 * The writer was asked once more, its second request quotes `refusal`, and no line leaves the request to a person; then that re-ask ends having made A11-301, and two sweeps settle it.
 * @param rig the rig whose writer is asked again
 */
/** The refusal the queue gave the writer run of A11-300, quoted in its re-ask. */
const QUEUE_REFUSAL = "the queue refused A11-300: A11-300 is a parent";

async function reaskMade(rig: ReturnType<typeof board>, refusal: string): Promise<void> {
  assert.equal(rig.writers().length, 2, "the writer is asked again");
  assert.ok(rig.writers()[1]!.request.includes(`> ${refusal}\n`), "with the refusal's words in its request");
  assert.ok(rig.logs.every((line) => !/a person (decides|queues it)/.test(line)), "no line leaves it to a person");
  rig.finish(1, ["A11-301"]);
  await rig.sweep();
  await rig.sweep();
}

test("A11-498: a run that made one ticket and ended with a failure is asked again once, with the failure's words in its request, and its re-ask's one ticket is queued", async () => {
  const failed = board();
  await failed.filed(["A11-300"], "no plan attached\nat somewhere");
  assert.equal(failed.queued.length, 0, "the ticket of a failed run is not queued");
  const refusal = "the writer run made A11-300 and ended with a failure: no plan attached";
  await reaskMade(failed, refusal);
  assert.deepEqual(failed.queued.map(({ keys }) => keys), [["A11-301"]]);
  assert.equal(failed.writers().length, 2, "and nothing more is asked");
});

test("A11-498: a run a person stopped on the board, having made a ticket, is not asked again: its ticket is left unqueued as the person left it", async () => {
  const stopped = board();
  await stopped.filed(["A11-300"], "stopped on the board; the workspace could not be closed");
  assert.equal(stopped.queued.length, 0);
  assert.equal(stopped.writers().length, 1, "the writer is not asked again");
  assert.deepEqual(stopped.state().tickets["o/r:@x/y@2"], { state: "filed", ticket: "A11-300", queue: false, queued: false });
  assert.ok(stopped.logs.some((line) => /was stopped on the board; the workspace could not be closed, so A11-300 is left unqueued as the person left it/.test(line)));
});

test("A11-498: a run that made two tickets is asked again once, with the refusal's words in its request, and the one ticket of the second run is queued", async () => {
  const refusal = "the writer run made 2 tickets (A11-300, A11-301) for one request; the board queues a request's ticket only when the run makes exactly one";
  const rig = board();
  await rig.filed(["A11-300", "A11-301"]);
  assert.equal(rig.queued.length, 0, "neither of the two is queued");
  assert.equal(rig.writers().length, 2, "the writer is asked again");
  const { request, id } = rig.writers()[1]!;
  assert.ok(request.includes(`## The last request was refused\n\nThe board asked for this ticket before, and could not queue what came back:\n\n> ${refusal}\n`), "the refusal's words, quoted");
  assert.ok(request.includes("File exactly one ticket this request can be queued with. The tickets named above already exist: relate the new one to them, and do not file them again."));
  assert.ok(request.startsWith("unattended: file one ticket for a Dependabot major update."), "the request itself is kept");
  assert.deepEqual(rig.state().tickets["o/r:@x/y@2"], { state: "requested", writerRun: id, at: rig.clock.at, attempts: 0, refusal, reasked: true });
  rig.finish(1, ["A11-302"]);
  await rig.sweep();
  await rig.sweep();
  assert.deepEqual(rig.queued.map(({ keys }) => keys), [["A11-302"]], "the second run's one ticket is queued");
  assert.deepEqual(rig.state().tickets["o/r:@x/y@2"], { state: "filed", ticket: "A11-302", queue: true, queued: true, reasked: true });
  assert.equal(rig.writers().length, 2, "and nothing more is asked");

  const twice = board();
  await twice.filed(["A11-300", "A11-301"]);
  twice.finish(1, ["A11-302", "A11-303"]);
  await twice.sweep();
  await twice.sweep();
  await twice.again()();
  assert.equal(twice.writers().length, 2, "a re-ask that makes two again is asked no third time, after a restart too");
  assert.equal(twice.state().tickets["o/r:@x/y@2"]!.state, "filed");
  assert.equal(twice.logs.filter((line) => line.includes("o/r:@x/y@2: the writer was asked again with the refusal and the board still cannot queue A11-302: the writer run made 2 tickets (A11-302, A11-303)")).length, 1, "said once");
});

test("A11-498: a ticket the queue refused is asked again once, with the queue's words in its request, and a second refusal asks no third time", async () => {
  const refused = board({ queueRefuses: true });
  await refused.filed(["A11-300"]);
  const refusal = "the queue refused A11-300: A11-300 is a parent";
  await reaskMade(refused, refusal);
  await refused.sweep();
  assert.equal(refused.writers().length, 2, "no third ask");
  assert.deepEqual(refused.state().tickets["o/r:@x/y@2"], { state: "filed", ticket: "A11-301", queue: false, queued: false, refusal: "the queue refused A11-301: A11-300 is a parent", reasked: true });
  assert.equal(refused.logs.filter((line) => line.includes("o/r:@x/y@2: the writer was asked again with the refusal and the board still cannot queue A11-301: the queue refused A11-301: A11-300 is a parent")).length, 1, "said once");

  const unread = board({ sourceHas: false });
  await unread.filed(["A11-300"]);
  assert.deepEqual(unread.state().tickets["o/r:@x/y@2"], { state: "filed", ticket: "A11-300", queue: true, queued: false }, "a ticket the tracker cannot read yet is tried again each sweep, not refused");
  assert.equal(unread.queued.length, 0);
  assert.equal(unread.writers().length, 1, "and the writer is not asked again");
});

test("A11-498: an add that throws with the ticket on the queue all the same (its save failed) is queued, not refused, so no second ticket is asked for", async () => {
  const rig = board({ queueSaveFails: true });
  await rig.filed(["A11-300"]);
  assert.equal(rig.writers().length, 1, "the writer is not asked again");
  assert.deepEqual(rig.state().tickets["o/r:@x/y@2"], { state: "filed", ticket: "A11-300", queue: true, queued: true });
  assert.ok(rig.logs.some((line) => line.includes("queued A11-300 for o/r:@x/y@2, though the add said ENOSPC: no space left on device")));
});

/**
 * Writer run `run`, a re-ask, makes a ticket the queue refuses again: no further run is asked for.
 * @param rig the rig whose writer runs are read
 * @param run the index of the re-ask's writer run
 */
async function refusedAgainAsksNoMore(rig: ReturnType<typeof board>, run: number): Promise<void> {
  rig.finish(run, ["A11-301"]);
  await rig.sweep();
  await rig.sweep();
  assert.equal(rig.writers().length, run + 1, "a refusal of a re-ask is asked no further time");
}

/**
 * An hour on, the sweep asks the writer again: run `runs` is the new one, and its request quotes `refusal`.
 * @param rig the rig whose writer runs are read
 * @param runs how many writer runs there are once the sweep has asked
 */
async function askedAnHourOnWith(rig: ReturnType<typeof board>, runs: number): Promise<void> {
  rig.advance(RETRY_MS);
  await rig.sweep();
  assert.equal(rig.writers().length, runs, "asked again an hour on, as any run that made no ticket");
  assert.ok(rig.writers()[runs - 1]!.request.includes(`> ${QUEUE_REFUSAL}\n`), "with the same words");
}

test("A11-498: a re-ask whose run is no longer on the board keeps its refusal: it is asked again with the same words later, and still no third time", async () => {
  const rig = board({ queueRefuses: true });
  await rig.filed(["A11-300"]);
  rig.store.set({ ...rig.store.get(), writers: rig.writers().slice(0, 1) });
  await rig.sweep();
  assert.equal(rig.state().tickets["o/r:@x/y@2"]!.state, "failed", "not taken back as a fresh request");
  assert.equal(rig.writers().length, 1, "not asked again at once");
  await askedAnHourOnWith(rig, 2);
  await refusedAgainAsksNoMore(rig, 1);
});

test("A11-498: a re-ask whose run makes no ticket keeps the refusal, and its retry an hour on is asked with the same words", async () => {
  const rig = board({ queueRefuses: true });
  await rig.filed(["A11-300"]);
  rig.finish(1, [], "the run stopped");
  await rig.sweep();
  assert.equal(rig.writers().length, 2, "not asked again at once");
  await askedAnHourOnWith(rig, 3);
  await refusedAgainAsksNoMore(rig, 2);
});

test("A11-498: the refusal section is kept whole, and the request is cut instead, when the two together would pass the writer's limit", () => {
  const long = withRefusal("x".repeat(WRITER_REQUEST_CHARS), "the queue refused A11-300: `rm -rf` " + BELL);
  assert.ok(long.length <= WRITER_REQUEST_CHARS, `${long.length} characters`);
  assert.ok(long.includes("(the request was cut short)\n\n## The last request was refused"));
  assert.ok(long.includes("> the queue refused A11-300: 'rm -rf'\n"), "quoted as data: no backtick, no control character");
  assert.equal(withRefusal("text", undefined), "text", "a first ask is unchanged");
  const keys = Array.from({ length: 25 }, (_, at) => `A11-${1000 + at}`);
  const many = withRefusal("text", `the writer run made 25 tickets (${keys.join(", ")}) for one request; the board queues a request's ticket only when the run makes exactly one`);
  assert.ok(many.includes(`(${keys.join(", ")}) for one request; the board queues a request's ticket only when the run makes exactly one\n`), "every key of a run that made the most tickets a run may make is quoted, uncut");
});
