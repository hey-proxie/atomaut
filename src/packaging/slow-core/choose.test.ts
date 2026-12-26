// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- chooses from modules held in memory; no program, no network
/** HEY-441: which end-to-end test files a change affects. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseFiles } from "../../../scripts/slow-core/choose.ts";

const tree: Record<string, string> = {
  "src/a.e2e.test.ts": "import \"./direct.test.support.ts\";\nimport \"./product.ts\";",
  "src/b.e2e.test.ts": "import \"./outer.test.support.ts\";",
  "src/c.e2e.test.ts": "import \"./product.ts\";",
  "src/unit.test.ts": "import \"./unit-only.test.support.ts\";",
  "src/direct.test.support.ts": "export {};",
  "src/outer.test.support.ts": "import \"./inner.ts\";",
  "src/inner.ts": "export {};",
  "src/unit-only.test.support.ts": "export {};",
  "src/bin.ts": "import \"./product.ts\";\nimport \"./shared.ts\";",
  "src/product.ts": "export {};",
  "src/shared.ts": "export {};",
  "src/d.e2e.test.ts": "import \"./shared.ts\";",
  "src/commands.ts": "const COMMANDS = { \"run:it\": \"run-it.ts\" };",
  "src/run-it.ts": "export {};",
  "src/listed.ts": "export {};",
  "src/guarded.ts": "if (process.argv[1]) {}",
  "src/e.e2e.test.ts": "import \"./run-it.ts\";\nimport \"./listed.ts\";\nimport \"./guarded.ts\";",
  "ui/src/page.ts": "import \"../../src/shown.ts\";",
  "src/shown.ts": "export {};",
  "src/f.e2e.test.ts": "import \"./shown.ts\";",
};
const sources = Object.entries(tree).map(([path, text]) => ({ path, text, raw: text }));
const chosen = (...changed: string[]): string[] => chooseFiles({ root: "/no-such-checkout", changed, sources, startedBy: "\"start\": \"node src/listed.ts\"" });

test("a changed end-to-end file is chosen, and a changed unit test file is not", () => {
  assert.deepEqual(chosen("src/c.e2e.test.ts", "src/unit.test.ts"), ["src/c.e2e.test.ts"]);
});

test("a support file chooses the end-to-end files that load it, directly and through another", () => {
  assert.deepEqual(chosen("src/direct.test.support.ts"), ["src/a.e2e.test.ts"]);
  assert.deepEqual(chosen("src/inner.ts"), ["src/b.e2e.test.ts"]);
});

test("changed files come first, then the others by how directly they load the change", () => {
  assert.deepEqual(chosen("src/inner.ts", "src/direct.test.support.ts", "src/c.e2e.test.ts"), ["src/c.e2e.test.ts", "src/a.e2e.test.ts", "src/b.e2e.test.ts"]);
});

test("a product file chooses nothing, whether imported, run by a command, named by package.json, started by itself or shown by the UI", () => {
  assert.deepEqual(chosen("src/product.ts", "src/run-it.ts", "src/listed.ts", "src/guarded.ts", "src/shown.ts"), []);
});

test("a support file that product code also loads chooses nothing", () => {
  assert.deepEqual(chosen("src/shared.ts"), []);
});

test("a deleted file chooses nothing, and neither does a support file only unit tests load", () => {
  assert.deepEqual(chosen("src/gone.e2e.test.ts", "src/gone.test.support.ts", "src/unit-only.test.support.ts"), []);
});
