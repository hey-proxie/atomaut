// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a host file that is not there; nothing reaches the network
/** `atomaut ticket:card` starts through `bin.ts`; what it answers is `card-command.test.ts`'s. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("run as a program, `atomaut ticket:card` says a host it cannot read on stderr and exits 1", () => {
  const ran = spawnSync(process.execPath, [fileURLToPath(new URL("../bin.ts", import.meta.url)), "ticket:card", "HEY-1"], { encoding: "utf8", env: { ...process.env, ATOMAUT_TICKET_HOST: "/nonexistent/host.json" } });
  assert.deepEqual([ran.status, ran.stdout], [1, ""]);
  assert.match(ran.stderr, /^ticket:card: .*\/nonexistent\/host\.json/);
});
