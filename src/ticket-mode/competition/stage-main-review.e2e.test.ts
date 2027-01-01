import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { runNode } from "../../lib/stand-ins/canary-run-fixture.ts";
import { NO_SANDBOX, stageWorld } from "./stage.test.support.ts";

test("HEY-641: by hand a fake stage asks the fake reviewer, and a fake reviewer beside live builders is refused", { skip: NO_SANDBOX }, () => {
  const world = stageWorld();
  const home = join(world.root, "home");
  mkdirSync(home);
  const hostFile = join(world.root, "host.json");
  writeFileSync(hostFile, JSON.stringify({ clones: { widgets: world.clone }, stateDir: join(world.root, "state"), tickets: { competitive: { enabled: true, reviewers: 1, maxUsd: 1 } } }));
  const request = join(world.root, "request.json");
  writeFileSync(request, JSON.stringify(world.request));
  const main = fileURLToPath(new URL("stage-main.ts", import.meta.url));
  const shell = { dir: world.root, env: { PATH: process.env.PATH, HOME: home, TMPDIR: world.temporary, ATOMAUT_HOST: hostFile } };
  const run = (...options: string[]) => runNode(shell, world.root, [main, request, ...options]);
  const refused = run("--fake-review", "true");
  assert.notEqual(refused.status, 0);
  assert.match(refused.output, /usage: stage-main/);
  const review = 'if grep -q "Review each one"; then echo \'{"findings":[]}\'; else echo "ANSWER: tie"; fi';
  const played = run("--fake", 'echo "// by $EVAL_TREE" >> "$EVAL_TREE/sum.mjs"', "--fake-review", review);
  assert.match(played.output, /"kind":"person","reason":"the reviewers call the candidates equal/);
});
