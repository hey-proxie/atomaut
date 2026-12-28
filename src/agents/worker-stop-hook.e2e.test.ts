/**
 * The project this file runs against is a recorded one, so the host file is set before the hook is imported: the hook's imports read the project's declaration when they are imported,
 * and with no host file that is wherever the suite happens to be run from. The fake code host is imported after the host file is named, as the hook is. Each pull request is stamped
 * with the repository it was listed from, since a bare `#<row>` in a body names that repository.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { HOST_FILE } from "./worker-stop-hook.test.support.ts";

const { main } = await import("./worker-stop-hook.ts");
process.env.ATOMAUT_HOST = HOST_FILE;

test("the program itself, run as the hook is: stop_hook_active ends in exit 0 and says nothing, and a payload that is not JSON exits 0 and says why", async () => {
  const program = fileURLToPath(new URL("../commands/agents/worker-stop-hook-cli.ts", import.meta.url));
  const run = (input: string) => spawnSync(process.execPath, [program], { input, encoding: "utf8", env: { PATH: process.env.PATH ?? "", ATOMAUT_HOST: HOST_FILE } });
  const continuing = await main(JSON.stringify({ stop_hook_active: true }), { argv: [], env: { PATH: process.env.PATH ?? "", ATOMAUT_HOST: HOST_FILE } });
  assert.deepEqual([continuing.code, continuing.say], [0, []]);
  const garbled = run("not json");
  assert.equal(garbled.status, 0);
  assert.match(garbled.stderr, /ALLOWED/);
});
