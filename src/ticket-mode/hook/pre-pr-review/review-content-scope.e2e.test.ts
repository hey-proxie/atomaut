/**
 * HEY-678: the gate by content, on a real repository: a later review is told what to read.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { LINES, run, withLine } from "./review-content-fixture.ts";

test("HEY-678: a later review is told what changed since the last, or that nothing did", () => {
  const it = run();
  it.write("app.ts", withLine(2, "mine"));
  it.write("more.ts", LINES);
  it.commit("feat: both");
  assert.equal(it.review().context, undefined, "the first review is of the whole diff");
  assert.match(it.review().context ?? "", /nothing changed since your last review/);
  it.write("app.ts", withLine(2, "fixed"));
  const { context = "" } = it.review();
  assert.match(context, /app\.ts in .*read `git -C .* diff [0-9a-f]{40} [0-9a-f]{40} -- app\.ts`/);
  assert.match(context, /callers/);
  assert.doesNotMatch(context, /more\.ts/);
});
