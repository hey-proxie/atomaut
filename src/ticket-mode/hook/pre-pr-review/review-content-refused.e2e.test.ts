/**
 * HEY-678: the gate by content, on a real repository: what the last review did not see is refused, and named.
 */
import { test } from "node:test";

import { assertRefused, LINES, reviewed, withLine } from "./review-content-fixture.ts";

test("HEY-678: a changed line, a new file and a changed skill file are each refused and named", () => {
  const it = reviewed();
  it.write("app.ts", withLine(20, "other"));
  it.write("new.ts", LINES);
  it.write("skills/review/SKILL.md", withLine(1, "changed"));
  it.commit("fix: more");
  const refused = it.bash("git push origin work");
  for (const named of [/these files are not as it last reviewed them/, /app\.ts/, /new\.ts/, /skills\/review\/SKILL\.md/]) assertRefused(refused, named);
});
