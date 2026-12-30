import assert from "node:assert/strict";
import { test } from "node:test";

import type { Entry, Queue } from "../../../queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "../../pool-context.types.ts";
import { HEAD, MINUTE } from "../pool-standoff-fixture.ts";
import { heldBy, isRereviewRecorded } from "./rereview-record.ts";

/** A pool over a queue whose finished run HEY-152 recorded its pull request, and a re-review of it, under a repository's old name; `moves` is what the board has learned of the repository. */
const OLD_NAME = "https://github.com/a11ign/agent-org/pull/7";
const NEW_NAME = "https://github.com/hey-proxie/atomaut/pull/7";
function transferredPool(moves?: Readonly<Record<string, string>>): PoolContext {
  const entry = { ticket: { key: "HEY-152" }, phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: "a11ign/agent-org", url: OLD_NAME }] } } as unknown as Entry;
  const rereview = { kind: "rereview", url: OLD_NAME, head: HEAD, at: 5 * MINUTE };
  const queue = { entries: [entry], max: 1, paused: false, runLog: { "HEY-152": [rereview] }, ...(moves !== undefined && { repoMoves: moves }) } as unknown as Queue;
  return { store: { get: () => queue }, refusedHeads: new Set<string>() } as unknown as PoolContext;
}

test("HEY-152: heldBy finds the run that recorded a pull request under the repository's old name from the address the code host lists now, and finds none without the move", () => {
  const moved = transferredPool({ "a11ign/agent-org": "hey-proxie/atomaut" });
  assert.equal(heldBy(moved, NEW_NAME)?.ticket.key, "HEY-152");
  assert.equal(heldBy(moved, OLD_NAME)?.ticket.key, "HEY-152", "and still finds it under the name it was recorded with");
  assert.equal(heldBy(moved, "https://github.com/hey-proxie/atomaut/pull/8"), undefined, "another pull request of the repository is no run's");
  assert.equal(heldBy(transferredPool(), NEW_NAME), undefined, "the cause: with no move the same pull request is no run's");
});

test("HEY-152: a re-review recorded in the run's log under the old name is recorded for the new address too, with the move and not without it", () => {
  const re = { url: NEW_NAME, head: HEAD, since: 4 * MINUTE };
  assert.equal(isRereviewRecorded(transferredPool({ "a11ign/agent-org": "hey-proxie/atomaut" }), re), true);
  assert.equal(isRereviewRecorded(transferredPool(), re), false);
});

test("HEY-152: when two runs hold one pull request under both names, heldBy answers the one that holds it under the address asked for, as it did before the move", () => {
  const context = transferredPool({ "a11ign/agent-org": "hey-proxie/atomaut" });
  const queue = context.store.get();
  const newer = { ticket: { key: "HEY-200" }, phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: "hey-proxie/atomaut", url: NEW_NAME }] } } as unknown as Entry;
  const both = { get: () => ({ ...queue, entries: [...queue.entries, newer] }) } as unknown as PoolContext["store"];
  const pool = { ...context, store: both } as PoolContext;
  assert.equal(heldBy(pool, NEW_NAME)?.ticket.key, "HEY-200");
  assert.equal(heldBy(pool, OLD_NAME)?.ticket.key, "HEY-152");
});
