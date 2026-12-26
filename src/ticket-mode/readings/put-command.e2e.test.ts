// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a host file under a temporary directory and no --file, so nothing is written; nothing reaches the network
/** `atomaut reading:put` starts as a program; what it does with a file is `put-command.test.ts`'s. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

test("run as a program, it ends with exit 2 without a --file", () => {
  const home = temporaryDirectory("reading-put-program-");
  const host = join(home, "host.json");
  writeFileSync(host, JSON.stringify({ clones: { a11ign: home }, stateDir: join(home, "state") }));
  const ran = spawnSync(process.execPath, [fileURLToPath(new URL("../../commands/ticket-mode/readings/put-cli.ts", import.meta.url))], { encoding: "utf8", env: { ...process.env, ATOMAUT_HOST: host, ATOMAUT_TICKET_HOST: host } });
  assert.equal(ran.status, 2, ran.stderr);
});
