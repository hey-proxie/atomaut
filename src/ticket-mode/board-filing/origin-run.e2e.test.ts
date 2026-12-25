// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- one temporary git repository; no network is reached
/** THE CONTRACT of `other-board.test.ts`'s stand-in for `origin`: what `realOriginRun` answers for a clone with one, and for a repository with none. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixtureGit } from "../../lib/git-fixture.ts";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { realOriginRun } from "../reviewer-port/reviewer-port.ts";

test("a clone's origin URL is printed with status 0, and a repository with no origin ends with another status", async () => {
  const dir = tmpDir("origin-run-");
  fixtureGit(dir, "init", "-q");
  assert.notEqual((await realOriginRun(dir)).status, 0);
  fixtureGit(dir, "remote", "add", "origin", "https://github.com/acme/shop.git");
  assert.deepEqual(await realOriginRun(dir).then(({ status, stdout }) => ({ status, stdout })), { status: 0, stdout: "https://github.com/acme/shop.git\n" });
});
