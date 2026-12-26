// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- no --out, refused before any request; nothing reaches the network
/** `triage-jev.ts` starts as a program; what a run does is `triage-jev.test.ts`'s. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("run as a program, it ends with exit 1 and its usage without --out", () => {
  const ran = spawnSync(process.execPath, [fileURLToPath(new URL("./triage-jev.ts", import.meta.url))], { encoding: "utf8" });
  assert.equal(ran.status, 1, ran.stderr);
  assert.match(ran.stderr, /usage: node src\/trace\/triage\/triage-jev\.ts --out/);
});
