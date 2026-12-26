/**
 * `pr:hold`'s command line refuses a condition outside the grammar.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HOLD_ENTRY = fileURLToPath(new URL("../../commands/pulls/pr-hold-cli.ts", import.meta.url));

test("pr:hold refuses an --until outside the grammar BEFORE it reads or writes anything", () => {
  const run = spawnSync("node", [HOLD_ENTRY, "2988", "--session=ceo", "--until=soon"], { encoding: "utf8", timeout: 20_000 });
  assert.equal(run.status, 2, run.stderr);
  assert.match(run.stderr, /REFUSING --until="soon": it is not a condition the gate can read/);
  const unknownFlag = spawnSync("node", [HOLD_ENTRY, "2988", "--session=ceo", "--untill=closed #1"], { encoding: "utf8", timeout: 20_000 });
  assert.notEqual(unknownFlag.status, 0, "a mistyped flag is still refused as unknown");
});
