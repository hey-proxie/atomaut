// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the installer is run into a temporary directory, and the door is read, never run
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../src/lib/temporary-fixture.ts";
import { door, PRE_3030 } from "./verdict-door.test.support.ts";

test("the plugin's installer leaves a byte-identical, executable door at the path it is given, and keeps what it replaced", () => {
  const root = temporaryDirectory("github-verdict-door-");
  const target = join(root, "reviewer", "bin", "pr-review-verdict");
  mkdirSync(join(root, "reviewer", "bin"), { recursive: true });
  writeFileSync(target, PRE_3030);
  const printed = execFileSync("bash", [door().installer, target], { encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
  const installed = readFileSync(target);
  const source = readFileSync(door().source);
  assert.ok(installed.equals(source), "byte-identical to the source");
  assert.ok((statSync(target).mode & 0o111) !== 0, "executable");
  assert.match(printed, /kept the previous door at .*\.bak-/);
});

/**
 * Runs the door with a PR number that is not digits.
 * @param environment the variables it runs with, on top of PATH and HOME
 */
const run = (environment: Record<string, string>) => spawnSync("bash", [door().source, "not-a-number", "convinced", "/nonexistent"], { encoding: "utf8", env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...environment } });

test("with GH_REPO unset the door run from the plugin's folder in a checkout reads the repository from the tool's project declaration, and refuses without one", () => {
  const declared = run({ ATOMAUT_HOST: process.env.ATOMAUT_HOST ?? "" });
  assert.match(declared.stderr, /PR number must be digits, got 'not-a-number'/, "it got past naming the repository, to the next check");
  const none = run({ ATOMAUT_HOST: join(temporaryDirectory("github-verdict-door-none-"), "host.json") });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /GH_REPO is unset and the project declaration cannot be read/, "POSITIVE CONTROL: a declaration that cannot be read is told");
});
