// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- queues in memory; nothing is read or spawned
/** HEY-48: every wording of "has no run on the board" opens a span, and a ticket with a run opens none. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { holderMove } from "../board-view/long-waits.ts";
import type { ViewEntry } from "../board-view/view-types-and-filters.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { noRunHolders } from "./no-run.ts";

const PULL = (n: number): string => `https://github.com/a11ign/agent-org/pull/${n}`;
const entry = (key: string, over: Record<string, unknown> = {}) => ({ ticket: { key }, phase: "queued", ...over }) as unknown as ViewEntry;
const blocker = (over: Record<string, unknown> = {}) => ({ key: "A11-253", state: "started", status: "In Progress", pulls: {}, ...over });
const merged = Object.fromEntries([1, 2].map((n) => [PULL(n), "merged"]));
const waiter = (over: Record<string, unknown> = {}, key = "A11-254") => entry(key, { blockers: [blocker({ pulls: merged })], ...over });
const queueOf = (...entries: ViewEntry[]): Queue => ({ entries }) as unknown as Queue;
const closes = { [PULL(1)]: { kind: "none" }, [PULL(2)]: { kind: "closes" } };
const partial = { [PULL(1)]: { kind: "none" }, [PULL(2)]: { kind: "partial", remains: "step 1 of 2" } };

const FORMS: [string, ViewEntry, string][] = [
  ["completing it", waiter({ blockersDeclared: closes }), "completes it"],
  ["queuing it", waiter({ blockersDeclared: partial }), "queues it"],
  ["reading its pull requests", waiter(), "reading its merged pull requests"],
  ["a person decides", waiter({ blockers: [blocker({ state: "unstarted" })] }), "a person decides"],
];

for (const [form, queued, words] of FORMS) {
  test(`HEY-48: the board says "has no run on the board" of a ticket in the form "${form}", and that opens a span`, () => {
    assert.match(holderMove("A11-253", [queued]).words, new RegExp(`has no run on the board.*${words}`));
    assert.deepEqual(noRunHolders({ queue: queueOf(queued) }), [{ id: "A11-253", label: `A11-253 (${form}), holding back A11-254` }]);
  });
}

test("HEY-48: a ticket with a run on the board, of any phase, opens no span", () => {
  const closing = waiter({ blockersDeclared: closes });
  const finished = entry("A11-253", { phase: "finished" });
  const running = entry("A11-253", { phase: "running" });
  assert.deepEqual(noRunHolders({ queue: queueOf(closing, finished) }), []);
  assert.deepEqual(noRunHolders({ queue: queueOf(closing, running) }), []);
});

test("HEY-48: one ticket holding back two runs is one span, and names both", () => {
  const board = queueOf(waiter({ blockersDeclared: closes }), waiter({ blockersDeclared: closes }, "A11-256"));
  assert.deepEqual(noRunHolders({ queue: board }).map(({ id, label }) => [id, label]), [["A11-253", "A11-253 (completing it), holding back A11-254, A11-256"]]);
});

test("HEY-48: a run that waits on another run's files is not a ticket with no run", () => {
  const waitingRun = entry("A11-254");
  assert.deepEqual(noRunHolders({ queue: queueOf(waitingRun) }), []);
});
