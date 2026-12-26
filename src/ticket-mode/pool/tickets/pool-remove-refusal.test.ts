// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker and the clock are fakes; the board listens on no port and nothing is spawned
/** HEY-107: Remove takes only a queued run, and Dismiss takes a finished one off the board and out of needs_attention. Each test runs the pool's own `remove` or `dismiss` over the real queue. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { attentionItems } from "../../../mcp/needs-attention.ts";
import type { QueueRead } from "../../../mcp/board/board-reads.types.ts";
import { createFakeTracker } from "../../../plugins/fakes/tracker.ts";
import { herdrName } from "../pool.ts";
import { answerFixture } from "../fixtures/pool-answer-fixture.ts";
import { poolFixture } from "../pool-fixture.ts";
import { createBoard } from "../../server.ts";
import { queueView } from "../../queue-view/queue-view.ts";
import type { RefusalAnswer } from "./pool-remove-refusal.types.ts";

const ASKED = { kind: "needs-human", reason: "Which colour?" };
const FINISHED_REFUSAL = { message: "NBF-1 is finished, not queued: Remove takes only a queued run off the queue; Dismiss takes a finished run off the board" };

/** The board's own routes over the pool of `made`, whose queue the tests read: the board's own store stays empty, so only what the pool does to the fixture's queue is read. */
function boardOver(made: ReturnType<typeof answerFixture>) {
  const directory = temporaryDirectory("ticket-remove-refusal-");
  return createBoard({ settings: made.settings, source: createFakeTracker(), codeHost: createFakeCodeHost(), key: "a".repeat(48), queuePath: join(directory, "queue.json"), choicePath: join(directory, "choice.json"), pool: made.pool, now: () => 100 });
}

/** The queue of `made` as `GET /api/queue` sends it, in the shape `needs_attention` reads. */
const queueSent = (made: ReturnType<typeof answerFixture>): QueueRead =>
  queueView({ store: made.store, pool: {}, update: () => ({ version: null, note: null, next: null }), settings: made.settings } as unknown as Parameters<typeof queueView>[0]) as unknown as QueueRead;

const needsYou = (made: ReturnType<typeof answerFixture>) => attentionItems({ asks: [], queue: queueSent(made), health: null }, 1000).filter(({ kind }) => kind === "needs-you");

test("HEY-107: Remove refuses a finished run, naming Dismiss, and changes nothing", async () => {
  const made = answerFixture();
  await made.endsOn(ASKED);
  const before = made.store.get();
  assert.equal(made.entry("NBF-1").phase, "finished");
  await assert.rejects(made.pool.remove("NBF-1"), FINISHED_REFUSAL);
  assert.equal(made.store.get(), before, "the queue is the object it was: nothing was written");
});

test("HEY-107: Remove refuses a running run, naming Stop, and changes nothing", async () => {
  const made = answerFixture();
  await made.pool.tick();
  made.status.set(herdrName("NBF-1"), "working");
  await made.pool.tick();
  const before = made.store.get();
  assert.equal(made.entry("NBF-1").phase, "running");
  await assert.rejects(made.pool.remove("NBF-1"), { message: "NBF-1 is running, not queued: Stop it first" });
  assert.equal(made.store.get(), before);
});

test("HEY-107: Remove still takes a queued run off, and a key with no run stays a no-op", async () => {
  const made = poolFixture({ keys: ["NBF-1", "NBF-2"], max: 1 });
  await made.pool.tick();
  assert.deepEqual([made.entry("NBF-1").phase, made.entry("NBF-2").phase], ["running", "queued"], "POSITIVE CONTROL: the second run is queued behind the cap");
  await made.pool.remove("NBF-2");
  assert.deepEqual(made.store.get().entries.map((entry) => entry.ticket.key), ["NBF-1"]);
  await made.pool.remove("NBF-9");
  assert.deepEqual(made.store.get().entries.map((entry) => entry.ticket.key), ["NBF-1"]);
});

test("HEY-107: POST /api/queue/<key>/remove answers 409 with the pool's sentence for a finished run, and the run stays", async () => {
  const made = answerFixture();
  await made.endsOn(ASKED);
  const [status, answer] = await boardOver(made).api("POST", "/api/queue/NBF-1/remove", { body: {} }) as [number, RefusalAnswer];
  assert.equal(status, 409);
  assert.equal(answer.error, FINISHED_REFUSAL.message);
  assert.equal(made.entry("NBF-1").phase, "finished", "the run is still on the board");
});

test("HEY-107: Dismiss through the board's route takes a parked finished Needs-you run off the board, closes its workspace, and out of needs_attention", async () => {
  const made = answerFixture();
  await made.endsOn(ASKED);
  assert.equal(made.entry("NBF-1").workspace, "w1", "the run is parked on its question");
  assert.deepEqual(needsYou(made).map(({ key }) => key), ["NBF-1"], "POSITIVE CONTROL: needs_attention lists it before");
  const closed = () => made.herdr.calls.filter((arguments_) => arguments_.includes("close") && arguments_.includes("w1")).length;
  assert.equal(closed(), 0);
  const [status] = await boardOver(made).api("POST", "/api/queue/NBF-1/dismiss", { body: {} }) as [number, unknown];
  assert.equal(status, 200);
  assert.deepEqual(made.store.get().entries, [], "the run left the board");
  assert.equal(closed(), 1, "its parked workspace was closed first");
  assert.deepEqual(needsYou(made), [], "and needs_attention lists nothing");
});
