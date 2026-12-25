// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the script on a queue through a pipe; nothing reaches the network
/** `scripts/check-wait-state.ts` starts as a program and reads standard input; what it reports is `wait-state.test.ts`'s. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("run as a program, it reads the entries on standard input and exits 0 when the waits are clean", () => {
  const ran = spawnSync(process.execPath, [fileURLToPath(new URL("../../../scripts/check-wait-state.ts", import.meta.url))], { encoding: "utf8", input: "[]" });
  assert.deepEqual([ran.status, ran.stdout.trim()], [0, "the waits are clean: 0 runs, none parked on a ticket wait, no wait cycle"], ran.stderr);
});
