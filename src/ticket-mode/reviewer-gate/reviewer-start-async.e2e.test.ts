// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- the one program is a door script this file writes into a temporary directory
/**
 * The verdict door really started: `reviewer-start-async.test.ts` answers it in process, and only a real start proves the script runs directly with that environment alone.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { runDoorAsync } from "./reviewer-start-async.ts";

afterEach(() => { delete process.env.A11Y_SECRET_OF_THE_BOARD; });

test("runDoorAsync starts a door script directly, and it sees the reviewer's environment and not the board's", async () => {
  const directory = temporaryDirectory("door-");
  const file = join(directory, "pr-review-verdict");
  writeFileSync(file, `#!/bin/sh\nenv | sort > '${join(directory, "env.txt")}'\n`);
  chmodSync(file, 0o755);
  process.env.A11Y_SECRET_OF_THE_BOARD = "do not pass";
  await runDoorAsync(file, ["12", "convinced", "/v.md"], { A11Y_REVIEWER_SESSION: "reviewer-12" });
  const environment = readFileSync(join(directory, "env.txt"), "utf8");
  assert.match(environment, /A11Y_REVIEWER_SESSION=reviewer-12/);
  assert.doesNotMatch(environment, /A11Y_SECRET_OF_THE_BOARD/);
});
