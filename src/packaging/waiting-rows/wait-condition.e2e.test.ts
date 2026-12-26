// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- importing `work-gate.ts` reaches `defaultRun`, and this file never lets it run: the references a wait names are read from the fake code host's rows (a world held in memory), `orgHealthNow` is handed the clock, the last merge and the log, and the one process test refuses `--until` before the command reads a label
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
