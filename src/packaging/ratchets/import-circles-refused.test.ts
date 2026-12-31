/** The lint refuses files that import each other in a circle, in every kind of source file. Each test lints real files with the repository's own configuration, so it fails when `import-x/no-cycle` is off. */
import assert from "node:assert/strict";
import { realpathSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";

import { ESLint, type Linter } from "eslint";

import config from "../../../eslint.config.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

const RULE = "import-x/no-cycle";

/**
 * The names of the files the rule reports, when `files` stand in one folder.
 * @param files each file's text, by its name
 */
async function filesInCircles(files: Record<string, string>): Promise<string[]> {
  const root = realpathSync(temporaryDirectory("import-circles-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
  const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: config as Linter.Config[], ruleFilter: ({ ruleId }) => ruleId === RULE });
  const results = await eslint.lintFiles(Object.keys(files));
  assert.deepEqual(results.flatMap(({ messages }) => messages.filter(({ fatal }) => fatal)), []);
  return results.filter(({ messages }) => messages.some(({ ruleId, severity }) => ruleId === RULE && severity === 2)).map(({ filePath }) => basename(filePath)).toSorted(compareCodeUnits);
}

test("two files that import each other are both refused", async () => {
  const files = {
    "order.ts": 'import { rowOf } from "./row.ts";\nexport const orderOf = (id: number): number => rowOf(id);\n',
    "row.ts": 'import { orderOf } from "./order.ts";\nexport const rowOf = (id: number): number => orderOf(id);\n',
  };
  assert.deepEqual(await filesInCircles(files), ["order.ts", "row.ts"]);
});

test("an `import()` inside a function closes a circle too", async () => {
  const files = {
    "order.ts": 'export const orderOf = async (): Promise<unknown> => import("./row.ts");\n',
    "row.ts": 'import { orderOf } from "./order.ts";\nexport const rowOf = (): Promise<unknown> => orderOf();\n',
  };
  assert.deepEqual(await filesInCircles(files), ["order.ts", "row.ts"]);
});

test("two `.astro` pages that import each other are both refused", async () => {
  const files = {
    "page.astro": '---\nimport Shell from "./shell.astro";\n---\n<Shell />\n',
    "shell.astro": '---\nimport Page from "./page.astro";\n---\n<Page />\n',
  };
  assert.deepEqual(await filesInCircles(files), ["page.astro", "shell.astro"]);
});

test("files that lead one way, or back by a type alone, are not", async () => {
  const files = {
    "order.ts": 'import type { Row } from "./row.ts";\nexport const countOf = (rows: readonly Row[]): number => rows.length;\n',
    "page.astro": '---\nimport { rowCount } from "./row.ts";\n---\n<p>{rowCount}</p>\n',
    "row.ts": 'import { countOf } from "./order.ts";\nexport type Row = { id: number };\nexport const rowCount = countOf([]);\n',
  };
  assert.deepEqual(await filesInCircles(files), []);
});
