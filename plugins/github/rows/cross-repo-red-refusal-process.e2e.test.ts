// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the `gh` here is a stub first on PATH of a spawned sweep; nothing reaches GitHub
/** The one real start of the sweep for `cross-repository-red-refusal-process.test.ts`: the real program reaches a real `gh` through the plugin. */
import { test } from "node:test";
import { appendFileSync, chmodSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LAB } from "../../../src/packaging/fixtures/cross-repository-red-world.ts";
import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import { actionsOf } from "./cross-repository-red-refusal.test.support.ts";
import assert from "node:assert/strict";

const SWEEP = fileURLToPath(new URL("../../../src/pulls/auto-arm-sweep.ts", import.meta.url));
const ANSWERS = new URL("./cross-repository-red-refusal.test.support.ts", import.meta.url).href;

/** The real sweep, with a `gh` that answers from the shared world and logs each call. */
function driveSweep() {
  const directory = temporaryDirectory("cross-repo-red-sweep-");
  const log = join(directory, "calls");
  appendFileSync(log, "");
  writeFileSync(join(directory, "gh"), String.raw`#!${process.execPath}
const args = process.argv.slice(2);
require("node:fs").appendFileSync(${JSON.stringify(log)}, args.join(" ").replaceAll("\n", " ") + "\n");
import(${JSON.stringify(ANSWERS)}).then(({ ghSays }) => {
  const said = ghSays(args, {});
  process.stdout.write(said.stdout ?? "");
  process.stderr.write(said.stderr ?? "");
  process.exitCode = said.status ?? 0;
});
`);
  chmodSync(join(directory, "gh"), 0o755);
  const proc = spawnSync(process.execPath, [SWEEP], { encoding: "utf8", env: { ...process.env, GITHUB_REPOSITORY: LAB, PATH: `${directory}:${process.env.PATH}` } });
  return { said: proc.stdout + proc.stderr, status: proc.status, ...actionsOf(readFileSync(log, "utf8").split("\n").filter(Boolean)) };
}

test("#992 (5) sweep, as a process: lab#81's reading is SKIPPED naming the files, nothing is merged, one comment is posted", () => {
  const out = driveSweep();
  assert.equal(out.merged, false, out.said);
  assert.match(out.said, /SWEEP: #81 SKIPPED -- the cross-repo leg of #81 fails on 2 test files/);
  assert.equal(out.status, 0, "a PR waiting on a declaration is not an arming failure, as a hold is not");
  assert.equal(out.commented.length, 1, out.said);
  assert.match(out.commented[0], /arm-refused: cross-repo-red /);
});

