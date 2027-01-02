/**
 * HEY-678: the gate by content, on a real repository: a file whose change is gone is read again.
 */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { LINES, run } from "./review-content-fixture.ts";

test("HEY-678: a later review is told of a file whose reviewed change is gone", () => {
  const it = run();
  it.write("more.ts", LINES);
  it.commit("feat: more");
  it.review();
  rmSync(join(it.checkout, "more.ts"));
  assert.match(it.review().context ?? "", /more\.ts/);
});
