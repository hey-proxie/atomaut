import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { createIntentHandler } from "./intent.ts";
import { INTENT_KINDS, type Intent } from "./provider-contract.ts";

/** A handler over a provider whose `interrupt` is `interrupt`, with the lines it wrote and what it logged. */
function harness(interrupt?: () => Promise<void>) {
  const lines: Record<string, unknown>[] = [];
  const logs: string[] = [];
  const handle = createIntentHandler({ provider: { interrupt }, ledger: { append: (entry) => lines.push(entry) }, log: (line) => logs.push(line) });
  return { handle, lines, logs };
}

test("each kind writes one intent line with no status, and only a stop interrupts", async () => {
  let interrupts = 0;
  const { handle, lines } = harness(async () => { interrupts += 1; });
  for (const kind of INTENT_KINDS) await handle({ kind });
  assert.deepEqual(lines, [
    { direction: "intent", intent: "stop", interrupted: true },
    { direction: "intent", intent: "wake", interrupted: false },
    { direction: "intent", intent: "sleep", interrupted: false },
  ]);
  assert.equal(interrupts, 1);
});

test("a stop for a provider with no interrupt is written as not interrupted", async () => {
  const { handle, lines } = harness();
  await handle({ kind: "stop" });
  assert.deepEqual(lines, [{ direction: "intent", intent: "stop", interrupted: false }]);
});

test("an interrupt that rejects is logged and written, and does not throw into the provider's loop", async () => {
  const { handle, lines, logs } = harness(async () => { throw new Error("the speaker is gone"); });
  await handle({ kind: "stop" });
  assert.deepEqual(lines, [{ direction: "intent", intent: "stop", interrupted: false, error: "Error: the speaker is gone" }]);
  assert.match(logs.join("\n"), /could not be interrupted: Error: the speaker is gone/);
});

test("a ledger that cannot be written does not stop the stop, and is said on the journal", async () => {
  let interrupts = 0;
  const logs: string[] = [];
  const handle = createIntentHandler({ provider: { interrupt: async () => { interrupts += 1; } }, ledger: { append: () => { throw new Error("disk full"); } }, log: (line) => logs.push(line) });
  await handle({ kind: "stop" });
  assert.equal(interrupts, 1);
  assert.match(logs.join("\n"), /could not be written to the ledger: Error: disk full/);
});

test("a kind outside the three is written as malformed and has no other effect", async () => {
  let interrupts = 0;
  const { handle, lines } = harness(async () => { interrupts += 1; });
  for (const intent of [{ kind: "shout" }, {}, undefined]) await handle(intent as unknown as Intent);
  assert.deepEqual(lines, [1, 2, 3].map(() => ({ direction: "intent", intent: null, reason: "malformed" })));
  assert.equal(interrupts, 0);
});

test("the module imports nothing that reaches the liaison's queue", () => {
  const queued = /from "[^"]*\/(converse|answers|session-queue)\.ts"/;
  const read = (name: string) => readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8");
  assert.match(read("./listen.ts"), queued, "the control: the scan finds such an import where there is one");
  assert.doesNotMatch(read("./intent.ts"), queued);
});

test("an interrupt that never settles is written down as not interrupted, and the handler returns", async () => {
  const { handle, lines } = harness(() => new Promise<void>(() => {}));
  let patience: ReturnType<typeof setTimeout> | undefined;
  const hung = new Promise<string>((resolve) => { patience = setTimeout(resolve, 3000, "hung"); });
  assert.equal(await Promise.race([handle({ kind: "stop" }).then(() => "returned"), hung]), "returned");
  clearTimeout(patience);
  assert.deepEqual(lines, [{ direction: "intent", intent: "stop", interrupted: false, error: "Error: `interrupt()` did not finish within 1s" }]);
});
