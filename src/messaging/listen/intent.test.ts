import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { INTENT_KINDS } from "../providers/provider-contract.ts";
import type { Intent } from "../providers/provider-contract.types.ts";
import { createIntentHandler } from "./intent.ts";
import type { SeatStop, SpeechInterrupt } from "./intent.types.ts";


const read = (name: string) => readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8");

/** A stop over a provider whose `interrupt` is `interrupt` still asks the seat port once, and writes what it said. */
async function assertSeatInterrupted(interrupt: SpeechInterrupt | undefined): Promise<void> {
  let asked = 0;
  const { handle, lines } = harness(interrupt, () => { asked += 1; return { outcome: "interrupted" }; });
  await handle({ kind: "stop" });
  assert.equal(asked, 1);
  assert.equal(lines[0].seat, "interrupted");
}

/** A stop whose seat port answers `outcome` writes `said` lines on the journal. */
async function assertLogged(outcome: string, said: number): Promise<void> {
  const { handle, logs } = harness(async () => {}, () => ({ outcome }));
  await handle({ kind: "stop" });
  assert.equal(logs.length, said, outcome);
}

/** A handler over a provider whose `interrupt` is `interrupt`, and the seat port `interruptSeat`, with the lines it wrote and what it logged. */
function harness(interrupt?: SpeechInterrupt, interruptSeat?: SeatStop) {
  const lines: Record<string, unknown>[] = [];
  const logs: string[] = [];
  const handle = createIntentHandler({ provider: { interrupt }, ledger: { append: (entry) => { lines.push(entry); } }, log: (line) => { logs.push(line); }, interruptSeat });
  return { handle, lines, logs };
}

test("each kind writes one intent line with no status, and only a stop interrupts", async () => {
  let interrupts = 0;
  const { handle, lines } = harness(async () => { interrupts += 1; });
  for (const kind of INTENT_KINDS) await handle({ kind });
  assert.deepEqual(lines, [
    { direction: "in", kind: "intent", intent: "stop", interrupted: true },
    { direction: "in", kind: "intent", intent: "wake", interrupted: false },
    { direction: "in", kind: "intent", intent: "sleep", interrupted: false },
  ]);
  assert.equal(interrupts, 1);
});

test("a stop for a provider with no interrupt is written as not interrupted", async () => {
  const { handle, lines } = harness();
  await handle({ kind: "stop" });
  assert.deepEqual(lines, [{ direction: "in", kind: "intent", intent: "stop", interrupted: false }]);
});

test("an interrupt that rejects is logged and written, and does not throw into the provider's loop", async () => {
  const { handle, lines, logs } = harness(async () => { throw new Error("the speaker is gone"); });
  await handle({ kind: "stop" });
  assert.deepEqual(lines, [{ direction: "in", kind: "intent", intent: "stop", interrupted: false, error: "Error: the speaker is gone" }]);
  assert.match(logs.join("\n"), /could not be interrupted: Error: the speaker is gone/);
});

test("a ledger that cannot be written does not stop the stop, and is said on the journal", async () => {
  let interrupts = 0;
  const logs: string[] = [];
  const handle = createIntentHandler({ provider: { interrupt: async () => { interrupts += 1; } }, ledger: { append: () => { throw new Error("disk full"); } }, log: (line) => { logs.push(line); } });
  await handle({ kind: "stop" });
  assert.equal(interrupts, 1);
  assert.match(logs.join("\n"), /could not be written to the ledger: Error: disk full/);
});

test("a kind outside the three is written as malformed and has no other effect", async () => {
  let interrupts = 0;
  const { handle, lines } = harness(async () => { interrupts += 1; });
  for (const intent of [{ kind: "shout" }, {}, undefined]) await handle(intent as unknown as Intent);
  assert.deepEqual(lines, [1, 2, 3].map(() => ({ direction: "in", kind: "intent", intent: null, reason: "malformed" })));
  assert.equal(interrupts, 0);
});

test("the module imports nothing that reaches the liaison's queue", () => {
  const queued = /from "[^"]*\/(converse|answers|session-queue(?:-program)?)(\/[\w-]+)?\.ts"/;
  assert.match('from "../answers/liaison-order.ts"', queued, "a part of one of them is one of them");
  assert.match(read("./listen-program.ts"), queued, "the control: the scan finds such an import where there is one");
  assert.doesNotMatch(read("./intent.ts"), queued);
});

test("an interrupt that never settles is written down as not interrupted, and the handler returns", async () => {
  const { handle, lines } = harness(() => new Promise<void>(() => {}));
  let patience: ReturnType<typeof setTimeout> | undefined;
  const hung = new Promise<string>((resolve) => { patience = setTimeout(resolve, 3000, "hung"); });
  const returned = (async () => { await handle({ kind: "stop" }); return "returned"; })();
  assert.equal(await Promise.race([returned, hung]), "returned");
  clearTimeout(patience);
  assert.deepEqual(lines, [{ direction: "in", kind: "intent", intent: "stop", interrupted: false, error: "TimeLimitError: `interrupt()` did not finish within 1s" }]);
});

test("HEY-69: a stop interrupts the speech and then the seat, and writes what became of each with no content", async () => {
  const order: string[] = [];
  const { handle, lines } = harness(async () => { order.push("provider"); }, () => { order.push("seat"); return { outcome: "interrupted" }; });
  await handle({ kind: "stop" });
  assert.deepEqual(order, ["provider", "seat"]);
  assert.deepEqual(lines, [{ direction: "in", kind: "intent", intent: "stop", interrupted: true, seat: "interrupted" }]);
});

test("HEY-69: the seat is interrupted when the speech could not be, or the provider has no interrupt", async () => {
  await assertSeatInterrupted(async () => { throw new Error("the speaker is gone"); });
  await assertSeatInterrupted(undefined);
});

test("HEY-69: a seat port that throws is written as failed, is said on the journal, and does not throw into the provider's loop", async () => {
  const { handle, lines, logs } = harness(async () => {}, () => { throw new Error("spawn herdr ENOENT"); });
  await handle({ kind: "stop" });
  assert.deepEqual(lines, [{ direction: "in", kind: "intent", intent: "stop", interrupted: true, seat: "failed", error: "Error: spawn herdr ENOENT" }]);
  assert.match(logs.join("\n"), /turn was not interrupted: Error: spawn herdr ENOENT/);
});

test("HEY-69: an absent seat is said on the journal, and one that was not working is not", async () => {
  for (const [outcome, said] of [["absent", 1], ["not-working", 0], ["blocked", 0]] as const) await assertLogged(outcome, said);
});

test("HEY-69: wake and sleep leave the seat alone", async () => {
  let asked = 0;
  const { handle } = harness(async () => {}, () => { asked += 1; return { outcome: "interrupted" }; });
  await handle({ kind: "wake" });
  await handle({ kind: "sleep" });
  assert.equal(asked, 0);
});
