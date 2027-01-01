/**
 * HEY-678: the gate by content, on a real repository: the later review's diff shows untracked files.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { run } from "./review-content-fixture.ts";

test("HEY-678: a later review's diff shows an untracked file the last one saw or did not", () => {
  const it = run();
  it.write("seen.ts", ["first"]);
  it.review();
  it.write("seen.ts", ["second"]);
  it.write("added.ts", ["added"]);
  const [, command = ""] = /read `git -C \S+ (diff [^`]+)`/.exec(it.review().context ?? "") ?? [];
  const shown = it.git(...command.split(" "));
  assert.match(shown, /-first\n\+second/);
  assert.match(shown, /\+added/);
});
