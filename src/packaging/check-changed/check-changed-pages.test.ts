/** HEY-639: a page under `docs/` is imported by nothing, so `check:changed` selects the tests that list its folder. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { buildImporterMap, loadSources } from "../../../scripts/rstest/import-graph.ts";
import { selectTests, suiteTestFiles } from "../../../scripts/rstest/select-tests.ts";
import { writeTree } from "./check-changed-checkout.test.support.ts";
import type { Tree } from "./check-changed-checkout.test.support.types.ts";

const lists = (folder: string): string => `import { readdirSync } from "node:fs";\nreaddirSync(new URL("${folder}", import.meta.url));\n`;

const FILES: Tree = {
  "src/x/lists-adrs.test.ts": lists("../../docs/adr"),
  "src/x/lists-guide.test.ts": lists("../../docs/guide"),
  "src/x/lists-source.test.ts": lists("../"),
  "src/x/tracked.test.ts": 'const command = "ls-files";\ncommand;\n',
  "docs/adr/0001-a.md": "x\n",
};

function selectedFor(changed: string): string[] {
  const root = writeTree(FILES);
  const paths = Object.keys(FILES).filter((path) => path.endsWith(".ts"));
  const sources = loadSources(root, paths);
  const selection = selectTests({ changed: [changed], testFiles: suiteTestFiles(paths), importers: buildImporterMap(root, sources), sources });
  assert.equal(selection.kind, "selected");
  return selection.kind === "selected" ? selection.tests.map((entry) => entry.file) : [];
}

test("HEY-639: a changed page under docs/ selects the tests that list its folder, and none that reads the whole tree or lists another", () => {
  assert.deepEqual(selectedFor("docs/adr/0001-a.md"), ["src/x/lists-adrs.test.ts"]);
  assert.deepEqual(selectedFor("docs/adr/0002-deleted.md"), ["src/x/lists-adrs.test.ts"]);
  assert.deepEqual(selectedFor("notes/adr/a.md"), []);
});
