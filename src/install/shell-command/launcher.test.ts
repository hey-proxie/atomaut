import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { shimTextFor, writeLauncher } from "./launcher.ts";

test("the shim runs through current, so an update that moves current changes what it runs", () => {
  assert.match(shimTextFor("/h/.atomaut/tool"), /^exec node '\/h\/\.atomaut\/tool\/current\/src\/bin\.ts' "\$@"$/m);
});

test("writeLauncher writes the text executable, atomically", () => {
  const path = join(temporaryDirectory("launcher-"), "bin", "atomaut");
  writeLauncher(path, shimTextFor("/h/.atomaut/tool"));
  assert.equal(readFileSync(path, "utf8"), shimTextFor("/h/.atomaut/tool"));
  assert.equal(statSync(path).mode & 0o777, 0o755);
});
