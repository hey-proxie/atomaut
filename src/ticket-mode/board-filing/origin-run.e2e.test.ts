/** THE CONTRACT of `other-board.test.ts`'s stand-in for `origin`: what `realOriginRun` answers for a clone with one, and for a repository with none. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { realOriginRun } from "../reviewer-port/reviewer-port/clone-repositories.ts";

test("a clone's origin URL is printed with status 0, and a repository with no origin ends with another status", async () => {
  const directory = temporaryDirectory("origin-run-");
  fixtureGit(directory, "init", "-q");
  const refused = await realOriginRun(directory);
  assert.notEqual(refused.status, 0);
  fixtureGit(directory, "remote", "add", "origin", "https://github.com/acme/shop.git");
  const { status, stdout } = await realOriginRun(directory);
  assert.deepEqual({ status, stdout }, { status: 0, stdout: "https://github.com/acme/shop.git\n" });
});
