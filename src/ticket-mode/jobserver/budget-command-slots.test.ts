/** `atomaut budget` names a suite slot's holder that has no lease (HEY-546), from what the machine reads, not the board. */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { UnleasedHolder } from "../../suite-slots/unleased-holders.types.ts";
import { command } from "./budget-command.test.support.ts";
import type { Host } from "./budget-command.test.support.types.ts";
import { main } from "./budget-command.ts";

const HOLDERS: readonly UnleasedHolder[] = [
  { slot: 1, label: "ticket HEY-542 · check:changed (/work)", heldMs: 902_000 },
  { slot: 0, label: "ticket HEY-543 · suite", heldMs: 1000, isUnread: true },
  { slot: 0, label: "", heldMs: null },
];

const LINES = [
  "suite slot 1: ticket HEY-542 · check:changed (/work) has held it for 15m02s with no lease, so it gets no more cores",
  "suite slot 0: ticket HEY-543 · suite: whether it has a lease cannot be read from here",
  "suite slot 0: no record of by whom holds it with no lease, so it gets no more cores",
];

/** What `atomaut budget`, then `budget --json`, say over a machine that reads `holders`, on a board that is served or away as `over` says. */
async function said(holders: readonly UnleasedHolder[], over: Host = {}) {
  const made = await command(over);
  const dependencies = { ...made.deps, unleasedHolders: () => holders };
  await main([], dependencies);
  await main(["--json"], dependencies);
  const [text, json] = made.out;
  return { lines: text!.split("\n").filter((line) => line.startsWith("suite slot")), json: JSON.parse(json!) };
}

for (const served of [true, false]) {
  test(`each holder with no lease has its line and its place in --json, with the board ${served ? "there" : "away"}`, async () => {
    const { lines, json } = await said(HOLDERS, { served });
    assert.deepEqual(lines, LINES);
    assert.deepEqual(json.unleasedHolders, HOLDERS);
  });
}

test("with no such holder nothing is said, and --json leaves the field out", async () => {
  const { lines, json } = await said([]);
  assert.deepEqual(lines, []);
  assert.equal("unleasedHolders" in json, false);
});

test("a machine that reads no holders is said nothing of", async () => {
  const made = await command();
  assert.equal(await main([], made.deps), 0);
  assert.doesNotMatch(made.out.join("\n"), /suite slot/);
});
