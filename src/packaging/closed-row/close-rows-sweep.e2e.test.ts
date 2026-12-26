// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the sweep refuses before it asks anything of GitHub
/** The sweep started once as a program, so that its entry is proved to run it. Its cases are in `close-rows-sweep.test.ts`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { withoutKeys } from "../../lib/values/without-keys.ts";

const SCRIPT = fileURLToPath(new URL("../../commands/close-rows-sweep-cli.ts", import.meta.url));

test("close-rows-sweep.ts started as a program with no GITHUB_REPOSITORY says CANNOT ASK and exits 2", () => {
  const ran = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: withoutKeys(process.env, "GITHUB_REPOSITORY") });
  assert.equal(ran.status, 2, ran.stderr);
  assert.match(ran.stderr, /GITHUB_REPOSITORY is unset/);
});
