// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the tracker, herdr and the clock are fakes, and the clones' origins are read through a stub or from a throwaway repository; nothing reaches GitHub
/**
 * HEY-109: the background start reads of a clone whose real origin names a moved repository.
 */
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { realOriginRun } from "../reviewer-port/reviewer-port.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import assert from "node:assert/strict";
import { CLONE, OLD, NEW } from "./transfer-check.test.support.ts";

test("HEY-109: the board's background start reads make the check: a clone whose real origin names a moved repository is held on the next pass", async () => {
  const directory = temporaryDirectory("transfer-clone-");
  const clone = join(directory, CLONE);
  execFileSync("git", ["init", "--quiet", clone], { env: sandboxGitEnvironment() });
  execFileSync("git", ["-C", clone, "remote", "add", "origin", `https://github.com/${OLD}.git`], { env: sandboxGitEnvironment() });
  const host = createFakeCodeHost();
  host.seedRepositoryName(OLD, NEW);
  const made = poolFixture({ keys: ["NBF-1"], clones: { [CLONE]: clone } });
  const pool = made.restart({ codeHost: host, originRun: realOriginRun });
  await pool.tick();
  assert.equal(made.store.get().repoHolds?.[CLONE]?.movedTo, NEW);
  const queue = made.store.get();
  assert.equal(queue.repoHolds?.[CLONE]?.configured, OLD);
});
