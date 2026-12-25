// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: defaultGh -- `wake.ts`'s only `execFileSync("gh", ...)` (the escalation half's runner, `escalateStuck`'s default `run`) lives at a private, unexported binding this file never calls: every herdr seam here is handed an injected `run`, including the subprocess ticks at the foot of this file, whose stuck array is always empty so `escalateStuck` never iterates into it. What row mode asks of GitHub (the escalation's label, the drop's comment, the rows an engineer holds) is the fake code host's world (A11-160, step 9).
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHandoffs, queueHandoff, HANDOFF_QUEUE_FILE } from "../../wake/seat-reset.ts";
import { dropUnknownHandoffs, UNKNOWN_SESSION_MS } from "../../wake/session-endings.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { forge } from "./stand-ins-fixture.ts";
import type { UnknownSeat, UnknownTickOptions } from "./unknown-session-bound.types.ts";

afterEach(() => forgetActivation());

const UNKNOWN_NOW = Date.parse("2026-10-15T08:00:00Z");

const UNKNOWN_PROMPT = "Sent to you by `ceo` (reply on the row):\n\nThe review of #1325 is still owed.";

test("an order for a session the org does not know is dropped at the bound, with one line naming it and a comment on the row it carried", () => {
  const directory = mkdtempSync(join(tmpdir(), "unknown-handoff-"));
  try {
    assertDroppedAtBound(join(directory, HANDOFF_QUEUE_FILE));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertDroppedAtBound(queuePath: string) {
  const order = queueHandoff(queuePath, { session: "worker-agent-org-1325", prompt: UNKNOWN_PROMPT, now: UNKNOWN_NOW });
  const world = forge(1325);
  const atBound = assertKeptUntilBound(queuePath, order.id);
  const [line] = atBound.lines;
  assertDropLine(line, order.id);
  assertDropTold(world, order.id);
  assertDropRecorded(queuePath, order.id);
}

function assertKeptUntilBound(queuePath: string, orderId: string) {
  const first = unknownTick({ queuePath, agents: [], now: UNKNOWN_NOW });
  assert.deepEqual(first.kept.map((h) => h.id), [orderId], "the first tick that sees the session unknown starts its clock and keeps the order");
  assert.deepEqual(first.lines, []);
  const inside = unknownTick({ queuePath, agents: [], now: UNKNOWN_NOW + UNKNOWN_SESSION_MS - 1 });
  assert.deepEqual(inside.kept.map((h) => h.id), [orderId], "one millisecond inside the bound the order is still waiting");
  const atBound = unknownTick({ queuePath, agents: [], now: UNKNOWN_NOW + UNKNOWN_SESSION_MS });
  assert.deepEqual(atBound.kept, [], "at the bound the order leaves the queue");
  assert.equal(atBound.lines.length, 1, `one line for the drop; got ${JSON.stringify(atBound.lines)}`);
  return atBound;
}

function assertDropLine(line: string, orderId: string) {
  assert.ok(line.startsWith(`DROPPED ${orderId}: "worker-agent-org-1325"`), line);
  assert.ok(line.includes("carrying #1325"), `the line names the row the order carried: ${line}`);
  assert.equal(line.trimEnd().includes("\n"), false, "the drop is ONE line");
}

function assertDropTold(world: ReturnType<typeof forge>, orderId: string) {
  const told = world.rows.get(1325)?.comments ?? [];
  assert.equal(told.length, 1, "the row it carried is told once");
  assert.ok(told[0].body.includes(`Order ${orderId} was written for "worker-agent-org-1325"`), `and the comment says which order was dropped: ${told[0].body}`);
}

function assertDropRecorded(queuePath: string, orderId: string) {
  const records = readFileSync(queuePath, "utf8").trim().split("\n").map((raw) => JSON.parse(raw));
  const record = records.at(-1);
  assert.equal(record.dropped, orderId, "the drop is a record, not a delivery");
  assert.equal(record.prompt, UNKNOWN_PROMPT, "the record carries the text, so the drop loses none");
}

test("an order for a WORKING session is not dropped, however long it waits, and neither is one whose account is paused", () => {
  const directory = mkdtempSync(join(tmpdir(), "unknown-handoff-"));
  try {
    assertWorkingOrPausedKept(join(directory, HANDOFF_QUEUE_FILE));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertWorkingOrPausedKept(queuePath: string) {
  const order = queueHandoff(queuePath, { session: "worker-agent-org-1325", prompt: UNKNOWN_PROMPT, now: UNKNOWN_NOW });
  const world = forge(1325);
  assertWorkingKept(queuePath, order.id);
  assertPausedKept(queuePath, order.id, world);
}

function assertWorkingKept(queuePath: string, orderId: string) {
  const working: UnknownSeat[] = [{ label: "worker-agent-org-1325", status: "working" }];
  unknownTick({ queuePath, agents: working, now: UNKNOWN_NOW });
  const busy = unknownTick({ queuePath, agents: working, now: UNKNOWN_NOW + 3 * UNKNOWN_SESSION_MS });
  assert.deepEqual(busy.kept.map((h) => h.id), [orderId], "a working session's order is kept, however long past the bound");
  assert.deepEqual(busy.lines, []);
}

function assertPausedKept(queuePath: string, orderId: string, world: ReturnType<typeof forge>) {
  const late = UNKNOWN_NOW + 6 * UNKNOWN_SESSION_MS;
  unknownTick({ queuePath, agents: [], now: late });
  const paused = unknownTick({ queuePath, agents: [], now: late + UNKNOWN_SESSION_MS, paused: true });
  assert.deepEqual(paused.kept.map((h) => h.id), [orderId], "an account paused by the limit keeps every order, even one unknown past the bound");
  assert.deepEqual(world.rows.get(1325)?.comments, [], "nothing is said on a row about an order that is kept");
}

test("a session that comes back starts the bound again: the clock is cleared while it is known", () => {
  const directory = mkdtempSync(join(tmpdir(), "unknown-handoff-"));
  try {
    assertClockRestartsWhenKnown(join(directory, HANDOFF_QUEUE_FILE));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertClockRestartsWhenKnown(queuePath: string) {
  const order = queueHandoff(queuePath, { session: "worker-agent-org-1325", prompt: UNKNOWN_PROMPT, now: UNKNOWN_NOW });
  const world = forge(1325);
  unknownTick({ queuePath, agents: [], now: UNKNOWN_NOW });
  unknownTick({ queuePath, agents: [{ label: "worker-agent-org-1325", status: "idle" }], now: UNKNOWN_NOW + UNKNOWN_SESSION_MS / 2 });
  const again = unknownTick({ queuePath, agents: [], now: UNKNOWN_NOW + UNKNOWN_SESSION_MS });
  assert.deepEqual(again.kept.map((h) => h.id), [order.id], "unknown again at the old bound is a NEW clock, not a drop");
  assert.deepEqual(world.rows.get(1325)?.comments, []);
}

/**
 * One tick of the drop, reading the queue the way the tick does, so a drop made on one tick is not there on the next. Its `post` is ignored: the fake code host writes the row comment itself (A11-160, step 9).
 * @param given the tick's inputs
 * @param given.queuePath the handoff queue file the tick reads and drops from
 * @param given.agents the sessions herdr reports this tick
 * @param given.now the tick's clock, in milliseconds
 * @param given.paused whether the account is paused by the limit
 */
function unknownTick({ queuePath, agents, now, paused = false }: UnknownTickOptions) {
  return dropUnknownHandoffs(readHandoffs(queuePath), { agents, roster: [], isLead: () => false, holder: () => null,
    post: () => "", queuePath, paused, now });
}
