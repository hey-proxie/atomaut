// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- every code host here is a fake injected through the pool context; no case asks which GitHub account the host declares
import { test } from "node:test";
import assert from "node:assert/strict";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { loadSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { handOffId, saveHandOffs, seen, withKey } from "../ticketless-pulls/hand-off-ledger.ts";
import type { HandOffBoard } from "./hand-off-held.types.ts";
import { HOUR, NOW, pullState, queueOf, run } from "./stall-cases.test.support.ts";
import { syncStalls } from "./sweep.ts";

const REPOSITORY = "a11ign/a11ign";
const PULL = "https://github.com/a11ign/a11ign/pull/5782";
const HEAD = "abcdef1234567890";

/** A board whose only open pull request is {@link PULL}, 5 hours without an event, over `entries` and a state directory that holds a hand-off ticket for it. */
function boardOf(entries: readonly Entry[]): HandOffBoard {
  const stateDirectory = temporaryDirectory("stalls-hand-off-");
  const id = handOffId(PULL, HEAD);
  saveHandOffs(stateDirectory, withKey(seen({}, id, { kind: "conflict", at: NOW - HOUR }), id, { key: "HEY-901", at: NOW - HOUR }));
  const codeHost = { readOwnLogin: async () => "a11ign-worker[bot]", openPullUrlsOf: async () => [PULL], readReviewState: async () => pullState(5 * HOUR), readPullFeedback: async () => null };
  const queue = queueOf(entries);
  const context = { settings: { stateDir: stateDirectory, stallTimeoutHours: { run: 3, pull: 3 } }, reviewer: {}, codeHost, store: { get: () => queue }, now: () => NOW } as unknown as PoolContext;
  return { ctx: context, stateDir: stateDirectory };
}

const stalled = (stateDirectory: string): string[] => loadSignals(stateDirectory).filter(({ kind }) => kind === "stalled").map(({ target = "" }) => target);

test("HEY-157: a pull request held by its hand-off, whose ticket is on the queue, gets no stalled signal", async () => {
  const { ctx, stateDir: stateDirectory } = boardOf([run("HEY-901", "running")]);
  await syncStalls(ctx, async () => [REPOSITORY]);
  assert.deepEqual(stalled(stateDirectory), []);
});

test("HEY-157: one whose hand-off ticket left the queue gets the stalled signal again", async () => {
  const { ctx, stateDir: stateDirectory } = boardOf([]);
  await syncStalls(ctx, async () => [REPOSITORY]);
  assert.deepEqual(stalled(stateDirectory), [PULL]);
});
