/**
 * HEY-678: the gate by content, on a real repository: what a review saw still counts after a commit, a clean merge and a release note.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { LINES, reviewed } from "./review-content-fixture.ts";

test("HEY-678: a push of reviewed content passes after a clean merge of main, an acceptance file, a changeset and a page under docs", () => {
  const it = reviewed();
  it.git("checkout", "--quiet", "main");
  it.write("app.ts", ["added above", ...LINES]);
  it.write("other.ts", LINES);
  it.commit("main moves");
  it.publishMain();
  it.git("checkout", "--quiet", "work");
  it.git("merge", "--quiet", "--no-edit", "main");
  for (const path of [".acceptance/work.md", ".changeset/note.md", "docs/guide/page.md"]) it.write(path, ["text"]);
  it.commit("docs: paperwork");
  it.bash("git commit -m x");
  assert.equal(it.bash("git push origin work").code, 0, "the last event is a commit, and everything it sends was reviewed");
});
