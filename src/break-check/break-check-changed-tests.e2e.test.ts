/** HEY-515: `break-check` tries the test files the change adds or changes before the nearer unchanged ones */
import { test } from "node:test";

import { fixtureGit } from "../lib/git/git-fixture.ts";
import { written } from "./break-check.e2e.test.support.ts";
import { assertFirstAndCaught, CATCHING, FAR, OFF, ON, recorded } from "./break-check-changed-tests.e2e.test.support.ts";

test("HEY-515: a committed test of the change runs first, and catches what nearer tests do not", async () => {
  const { root, runs } = recorded(OFF, { "value.ts": ON, [FAR]: CATCHING });
  fixtureGit(root, "add", "--all");
  fixtureGit(root, "commit", "--quiet", "--message=change");
  await assertFirstAndCaught(root, runs, ["--base", "HEAD~1"]);
});

test("HEY-515: an untracked test of the change runs first", async () => {
  const { root, runs } = recorded(OFF, {});
  fixtureGit(root, "rm", "--quiet", FAR);
  fixtureGit(root, "commit", "--quiet", "--message=without");
  written(root, { "value.ts": ON, [FAR]: CATCHING });
  await assertFirstAndCaught(root, runs, ["--base", "HEAD"]);
});
