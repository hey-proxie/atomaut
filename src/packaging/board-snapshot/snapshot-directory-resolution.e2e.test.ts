// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the one program is `git rev-parse` in the project checkout
/** #1352: the snapshot directory against git's own answer. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname as directoryOf, join as joinPath } from "node:path";
import { SNAPSHOT_DIR } from "../../board/board-snapshot.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";

test("#1352: the REAL SNAPSHOT_DIR is the git common dir's checkout plus runs/board-snapshots -- asked of git itself", () => {
  const common = execFileSync("git", ["-C", HOME_CHECKOUT, "rev-parse", "--path-format=absolute", "--git-common-dir"],
    { encoding: "utf8", env: sandboxGitEnvironment() }).trim();
  assert.equal(SNAPSHOT_DIR, joinPath(directoryOf(common), "runs", "board-snapshots"),
    "a second derivation: git's own answer, not this module's reading of git's files");
  assert.ok(SNAPSHOT_DIR.startsWith("/"), "absolute, so it cannot depend on where a script was launched");
});
