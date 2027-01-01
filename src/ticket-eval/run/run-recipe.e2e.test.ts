/**
 * What the sandbox of a trial gives a check with no network: the recipe's install is not repeated, the package manager is told there is no registry, and `localhost` is its own loopback.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { evaluate, NO_SANDBOX, runWorld, SOLVE_WHEN_BETTER, versionsOf, writeCase } from "./run.test.support.ts";
import type { LoggedBuild } from "./run.test.support.types.ts";

const skip = NO_SANDBOX;

const LISTEN = `node -e 'const s = require("node:net").createServer(); s.listen(0, "localhost", () => { console.log("listening on " + s.address().address); s.close(); })'`;
const PROBE = [
  LISTEN,
  'echo "offline=$pnpm_config_offline,$npm_config_offline trust=$pnpm_config_trust_lockfile verify=$pnpm_config_verify_deps_before_run"',
  'case "$pnpm_config_store_dir" in */cases/ABC-1/store) echo "store of the case";; esac',
  SOLVE_WHEN_BETTER,
].join("; ");

test("a recipe that starts by installing is scored without it, in a sandbox that knows its loopback and that it has no registry", { skip }, async () => {
  const world = runWorld();
  writeCase(world, { key: "ABC-1", check: "npm ci && node --test" });
  const { results, out } = await evaluate(world, [...versionsOf(world), "--fake", PROBE]);
  assert.deepEqual(results.trials.map(({ arm, outcome }) => `${arm} ${outcome}`), ["baseline failed", "candidate passed"]);
  const { output } = JSON.parse(readFileSync(join(out, "logs", "ABC-1-candidate-1.json"), "utf8")) as LoggedBuild;
  assert.match(output, /^listening on (127\.0\.0\.1|::1)$/m);
  assert.match(output, /^offline=true,true trust=true verify=false$/m);
  assert.match(output, /^store of the case$/m);
});
