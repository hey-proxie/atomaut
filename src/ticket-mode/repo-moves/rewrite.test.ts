// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure rewrites of the queue and of the reviewer memory; nothing is spawned and nothing reaches GitHub
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { noReviewerMemory } from "../reviewer-port/reviewer-port.ts";
import { movedKey, moveQueuePulls, moveReviewerMemory } from "./rewrite.ts";
import type { PublishedPulls, PullStatesEntry } from "./rewrite.types.ts";

const OLD = "https://github.com/a11ign/agent-org/pull/7";
const NEW = "https://github.com/hey-proxie/atomaut/pull/7";
const OTHER = "https://github.com/hey-proxie/other/pull/9";
const MOVES = { "a11ign/agent-org": "hey-proxie/atomaut" };
const prs = (url: string) => [{ repo: "a11ign/agent-org", url }];

/** A queue whose finished run recorded {@link OLD} everywhere the board keeps a run's pull request, with a reason that quotes it. */
function queueUnderOldName(): Queue {
  const entry = { ticket: { key: "HEY-152", description: `see ${OLD}` }, phase: "finished", outcome: { kind: "needs-human", reason: `waiting on ${OLD}`, prs: prs(OLD) }, review: prs(OLD), opened: prs(OLD),
    pullStates: { [OLD]: "open", [OTHER]: "open" }, pullHeads: { [OLD]: { head: "abc", review: "approved" } }, standoff: { url: OLD, head: "abc" } };
  const runLog = { "HEY-152": [{ kind: "verdict", url: OLD, head: "abc", review: "approved", at: 1 }, { kind: "note", text: `quoted ${OLD}`, at: 2 }] };
  return { entries: [entry], max: 1, paused: false, runLog, publish: { id: "p", keys: ["HEY-152"], prs: prs(OLD), phase: "finished", queuedAt: 1 } } as unknown as Queue;
}

test("HEY-152: moveQueuePulls rewrites the address in the outcome's, the review's and the opened pull requests, in the keys of the pull states and heads, and in the run log's events", () => {
  const moved = moveQueuePulls(queueUnderOldName(), MOVES);
  const entry = moved.entries[0] as unknown as Record<string, any>;
  assert.deepEqual(entry.outcome.prs, prs(NEW));
  assert.deepEqual(entry.review, prs(NEW));
  assert.deepEqual(entry.opened, prs(NEW));
  assert.deepEqual(entry.pullStates, { [NEW]: "open", [OTHER]: "open" }, "the key, and a repository that did not move is untouched");
  assert.deepEqual(Object.keys(entry.pullHeads), [NEW]);
  assert.equal(entry.standoff.url, NEW);
  assert.equal(moved.runLog?.["HEY-152"][0].kind === "verdict" && moved.runLog["HEY-152"][0].url, NEW);
  assert.deepEqual((moved.publish as unknown as PublishedPulls).prs, prs(NEW), "and the publish run's");
});

test("HEY-152: moveQueuePulls leaves free text that quotes the old address as it was written, whether a reason, a description or a log note", () => {
  const moved = moveQueuePulls(queueUnderOldName(), MOVES);
  const entry = moved.entries[0] as unknown as Record<string, any>;
  assert.equal(entry.outcome.reason, `waiting on ${OLD}`);
  assert.equal(entry.ticket.description, `see ${OLD}`);
  assert.deepEqual(moved.runLog?.["HEY-152"][1], { kind: "note", text: `quoted ${OLD}`, at: 2 });
});

test("HEY-152: moveQueuePulls returns the same queue when nothing moved: with no move, with a move of another repository, and once it has run", () => {
  const queue = queueUnderOldName();
  assert.equal(moveQueuePulls(queue, undefined), queue);
  assert.equal(moveQueuePulls(queue, {}), queue);
  assert.equal(moveQueuePulls(queue, { "x/y": "x/z" }), queue);
  const once = moveQueuePulls(queue, MOVES);
  assert.notEqual(once, queue);
  assert.equal(moveQueuePulls(once, MOVES), once, "idempotent: a second pass finds nothing to write");
});

test("HEY-152: a rewrite spells the address as GitHub spells the repository now, in its own case, so the code host's address finds it by an exact key", () => {
  const cased = { "a11ign/agent-org": "Hey-Proxie/AtomAut" };
  assert.equal(movedKey(cased, `${OLD}@abc`), "https://github.com/Hey-Proxie/AtomAut/pull/7@abc");
  const once = moveQueuePulls(queueUnderOldName(), cased);
  assert.deepEqual((once.entries[0] as unknown as Record<string, any>).opened, prs("https://github.com/Hey-Proxie/AtomAut/pull/7"));
  assert.equal(moveQueuePulls(once, cased), once, "and a second pass finds it moved already, whatever the case");
});

const holds = (states: Record<string, string>): Queue => ({ entries: [{ ticket: { key: "HEY-152" }, pullStates: states }], max: 1, paused: false } as unknown as Queue);

test("HEY-152: an object that holds a pull request under both names keeps the value written under the current name, wherever the old key stands", () => {
  for (const states of [{ [OLD]: "stale", [NEW]: "fresh" }, { [NEW]: "fresh", [OLD]: "stale" }]) {
    const moved = moveQueuePulls(holds(states), MOVES).entries[0] as unknown as PullStatesEntry;
    assert.deepEqual(moved.pullStates, { [NEW]: "fresh" });
  }
});

test("HEY-152: movedKey moves the base-merge memory's key for a pull request no run holds", () => {
  assert.equal(movedKey(MOVES, `unheld ${OLD}`), `unheld ${NEW}`);
});

test("HEY-152: movedKey moves a bare address and a url@head key, and leaves a key that only has an address inside it", () => {
  assert.equal(movedKey(MOVES, OLD), NEW);
  assert.equal(movedKey(MOVES, `${OLD}@abc123`), `${NEW}@abc123`);
  assert.equal(movedKey(MOVES, `${OLD}@abc123#rereview-recorded@5`), `${NEW}@abc123#rereview-recorded@5`);
  assert.equal(movedKey(MOVES, `a review of ${OLD}`), `a review of ${OLD}`);
  assert.equal(movedKey(MOVES, `${OLD}x`), `${OLD}x`);
});

test("HEY-152: moveReviewerMemory rewrites the url@head keys of started, resumed, rereviewed, reposts, unclaimed, looks, refusals and carried, and keeps each value", () => {
  const key = `${OLD}@abc`;
  const look = { at: 5, body: "the body", decisions: "d", plan: "p" };
  const memory = { ...noReviewerMemory(), started: new Set([key]), resumed: new Set([key]), rereviewed: new Set([key]), reposts: new Map([[key, { attempts: 2 }]]), unclaimed: new Map([[key, "why"]]),
    looks: new Map([[key, look]]), refusals: new Map([[key, { reason: "no", count: 3 }]]), carried: new Map([[key, { from: "x", review: "r", at: 1 }]]), heads: new Map([["seat-7", "abc"]]) };
  const moved = moveReviewerMemory(memory, MOVES);
  const wanted = `${NEW}@abc`;
  assert.deepEqual([...moved.started, ...moved.resumed, ...moved.rereviewed], [wanted, wanted, wanted]);
  assert.deepEqual([...moved.looks], [[wanted, look]], "the look keeps its plan and decisions");
  assert.deepEqual([...moved.reposts], [[wanted, { attempts: 2 }]]);
  assert.deepEqual([...moved.unclaimed], [[wanted, "why"]]);
  assert.deepEqual([...moved.refusals], [[wanted, { reason: "no", count: 3 }]]);
  assert.deepEqual([...moved.carried], [[wanted, { from: "x", review: "r", at: 1 }]]);
  assert.equal(moved.heads, memory.heads, "the seats name no address and are shared");
  assert.deepEqual([...memory.started], [key], "the memory it was given is as it was");
  assert.equal(moveReviewerMemory(moved, MOVES), moved, "idempotent");
  assert.equal(moveReviewerMemory(memory, undefined), memory);
});
