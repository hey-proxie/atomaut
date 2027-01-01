/** HEY-642: `atomaut improve` as a person starts it. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { runNode } from "../../lib/stand-ins/canary-run-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

const CLI = fileURLToPath(new URL("../../commands/readings/improve-cli.ts", import.meta.url));

test("the command ranks the board its variables name, and refuses what it does not take with exit code 1", () => {
  const directory = temporaryDirectory("improve-cli-");
  const hostFile = join(directory, "host.json");
  mkdirSync(join(directory, "state"));
  writeFileSync(hostFile, JSON.stringify({ stateDir: join(directory, "state"), clones: { app: "/abs/app" } }));
  const shell = { dir: directory, env: { ...process.env, ATOMAUT_HOST: hostFile, ATOMAUT_TICKET_HOST: hostFile } };
  const ranked = runNode(shell, directory, [CLI, "rank"]);
  assert.equal(ranked.status, 0, ranked.output);
  assert.match(ranked.output, /No repeated problem in the period\./);
  const refused = runNode(shell, directory, [CLI, "publish"]);
  assert.equal(refused.status, 1, refused.output);
  assert.match(refused.output, /atomaut improve: usage: atomaut improve rank/);
});
