// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- an unknown flag is refused before anything is read; nothing reaches the network
/** `atomaut ticket:page-reports` starts as a program; what it answers is `page-reports-command.test.ts`'s. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("run as a program, it refuses a flag it does not know: exit 2, on stderr", () => {
  const ran = spawnSync(process.execPath, [fileURLToPath(new URL("../commands/ticket-mode/page-reports-cli.ts", import.meta.url)), "--jsn"], { encoding: "utf8" });
  assert.deepEqual([ran.status, ran.stdout], [2, ""]);
  assert.match(ran.stderr, /unknown flag --jsn/);
});
