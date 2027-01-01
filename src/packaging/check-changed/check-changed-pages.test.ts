/** HEY-639: a page under `docs/` is imported by nothing, so `check:changed` selects the tests that list its folder. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { buildImporterMap, loadSources } from "../../../scripts/rstest/import-graph.ts";
import type { SelectedTest } from "../../../scripts/rstest/index.types.ts";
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

const AT_ANY_DEPTH: Tree = {
  "src/x/lists-docs.test.ts": 'import { readdirSync } from "node:fs";\nreaddirSync(new URL("../../docs", import.meta.url), { recursive: true });\n',
  "src/x/lists-root.test.ts": lists("../../"),
};

const IMPORTED_FOLDER: Tree = {
  "src/x/folder.ts": 'export const ADRS = new URL("../../docs/adr", import.meta.url);\n',
  "src/x/lists-imported.test.ts": 'import { readdirSync } from "node:fs";\nimport { ADRS } from "./folder.ts";\nreaddirSync(ADRS);\n',
};

const filesFor = (changed: string, files?: Tree): string[] => selectedFor(changed, files).map(({ file }) => file);

function selectedFor(changed: string, files: Tree = FILES): SelectedTest[] {
  const root = writeTree(files);
  const paths = Object.keys(files).filter((path) => path.endsWith(".ts"));
  const sources = loadSources(root, paths);
  const selection = selectTests({ changed: [changed], testFiles: suiteTestFiles(paths), importers: buildImporterMap(root, sources), sources });
  assert.equal(selection.kind, "selected");
  return selection.kind === "selected" ? selection.tests.map(({ file, why }) => ({ file, why })) : [];
}

test("HEY-639: a changed page under docs/ selects the tests that list its folder, and none that reads the whole tree or lists another", () => {
  assert.deepEqual(filesFor("docs/adr/0001-a.md"), ["src/x/lists-adrs.test.ts"]);
  assert.deepEqual(filesFor("docs/adr/0002-deleted.md"), ["src/x/lists-adrs.test.ts"]);
  assert.deepEqual(filesFor("notes/adr/a.md"), []);
  assert.deepEqual(filesFor("src/deeper/source.ts", AT_ANY_DEPTH), [], "a listing of the root alone sees no file below it");
});

test("HEY-639: a test that lists docs/ at any depth is selected and says what it reads, and one that lists only the root is not", () => {
  assert.deepEqual(selectedFor("docs/adr/0001-a.md", AT_ANY_DEPTH), [{ file: "src/x/lists-docs.test.ts", why: "reads docs, and docs/adr/0001-a.md changed" }]);
});

test("HEY-639: a folder a test lists by a name it imports is followed", () => {
  assert.deepEqual(filesFor("docs/adr/0001-a.md", IMPORTED_FOLDER), ["src/x/lists-imported.test.ts"]);
});
