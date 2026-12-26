// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `git` in a sandbox repository; nothing reaches `gh`, `herdr` or the network
/** The case of `moved-entries.test.ts` that asks git itself which file was renamed. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withGitSandbox } from "../../lib/git/git-sandbox.ts";
import { renamedSince } from "./moved-entries-fixture.ts";

const OLD = "src/a.test.ts";
const NEW = "src/sub/renamed.test.ts";

test("git's rename of a file since a commit is named as new path to old path", () => {
  withGitSandbox((box) => {
    mkdirSync(join(box.dir, "src", "sub"), { recursive: true });
    writeFileSync(join(box.dir, OLD), "// enough text of its own for git to know the file again\n".repeat(3));
    box.run(["add", "-A"]);
    box.commit("before the move");
    box.run(["mv", OLD, NEW]);
    assert.deepEqual([...renamedSince(box.dir, "HEAD")], [[NEW, OLD]]);
  });
});
