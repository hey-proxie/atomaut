/** HEY-720: files that a pull request adds as test data give no leftovers. */
import assert from "node:assert/strict";

import { testEach } from "../../lib/test-each.ts";
import { leftoversOf } from "./read.ts";

const sectionIn = (file: string) => ({ body: "", sections: [{ file, heading: "## Causes", text: "| Place | Cause |\n|---|---|\n| a | a race |" }] });

const FOLDERS = ["fixtures", "fixture", "__fixtures__", "replay", "replays", "testdata", "test-data", "test_data", "evals", "Fixtures"];

testEach("HEY-720: a table in a folder of test data is no leftover", [
  ...FOLDERS.map((folder) => ({ name: folder, file: `src/${folder}/case/causes.md` })),
  { name: "the first folder of the path", file: "fixtures/causes.md" },
  { name: "the file's own folder", file: "src/fixtures/causes.md" },
], ({ file }) => {
  assert.deepEqual(leftoversOf(sectionIn(file)), []);
});

testEach("HEY-720: a write-up in any other place is read, whatever part of a name it shares with test data", [
  { name: "a write-up under results", file: "middleware/results/dev-loop/A11-1/causes.md" },
  { name: "a folder that only holds the word", file: "src/fixtures-report/causes.md" },
  { name: "a folder that only ends in it", file: "src/new-evals/causes.md" },
  { name: "a file of that name", file: "docs/fixtures" },
], ({ file }) => {
  assert.deepEqual(leftoversOf(sectionIn(file)), [{ place: "a", reason: "a race" }]);
});
