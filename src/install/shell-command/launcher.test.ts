// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the shell runs only the text of install.sh's own heredoc; nothing is installed
import { test } from "node:test";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { shimTextFor, writeLauncher } from "./launcher.ts";
import assert from "node:assert/strict";

test("the shim runs through current, so an update that moves current changes what it runs", () => {
  assert.match(shimTextFor("/h/.atomaut/tool"), /^exec node '\/h\/\.atomaut\/tool\/current\/src\/bin\.ts' "\$@"$/m);
});

test("writeLauncher writes the text executable, atomically", () => {
  const path = join(temporaryDirectory("launcher-"), "bin", "atomaut");
  writeLauncher(path, shimTextFor("/h/.atomaut/tool"));
  assert.equal(readFileSync(path, "utf8"), shimTextFor("/h/.atomaut/tool"));
  assert.equal(statSync(path).mode & 0o777, 0o755);
});
