/** HEY-642: what a draft reads of a checkout's `origin`, on a disposable repository. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { hostCodeHost } from "./code-host.ts";
import { checkoutWithOrigin } from "./publish.test.support.ts";
import { originOf } from "./publish-tree.ts";

test("the repository of a checkout is read from its origin, and an origin that names no default branch is refused", () => {
  const { source } = checkoutWithOrigin();
  const empty = join(temporaryDirectory("improve-empty-"), "empty.git");
  fixtureGit(source, "init", "--quiet", "--bare", empty);
  fixtureGit(source, "remote", "set-url", "origin", empty);
  assert.throws(() => originOf(source), /names no default branch/);
  fixtureGit(source, "remote", "set-url", "origin", "https://github.com/o/atomaut.git");
  assert.equal(hostCodeHost.repositoryOf(source), "o/atomaut");
});
