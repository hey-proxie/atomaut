/**
 * HEY-678: the gate by content, on a real repository: a change of spaces alone, and a change taken back, are changes.
 */
import { test } from "node:test";

import { assertRefused, LINES, reviewed, withLine } from "./review-content-fixture.ts";

test("HEY-678: a line whose spaces alone changed is refused", () => {
  const it = reviewed();
  it.write("app.ts", withLine(20, "  mine"));
  it.commit("style: indent");
  assertRefused(it.bash("git push origin work"), /app\.ts/);
});

test("HEY-678: a reviewed change that was taken back is refused", () => {
  const it = reviewed();
  it.write("app.ts", LINES);
  it.commit("revert: mine");
  assertRefused(it.bash("git push origin work"), /app\.ts/);
});
