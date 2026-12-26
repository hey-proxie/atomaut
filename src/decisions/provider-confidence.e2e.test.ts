/** `provider-confidence.ts` starts as a program; its reading is `provider-confidence.test.ts`'s. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("run as a program, a window it cannot read ends it with exit 2", () => {
  const ran = spawnSync(process.execPath, [fileURLToPath(new URL("./provider-confidence.ts", import.meta.url)), "--since", "yesterday"], { encoding: "utf8" });
  assert.equal(ran.status, 2, ran.stderr);
  assert.match(ran.stderr, /CANNOT ASK: --since takes a number/);
});
