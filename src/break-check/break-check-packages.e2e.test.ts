/** HEY-489: what a copy links to: every `node_modules` git ignores, a workspace's own package as the copy's, and what `--link` names */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../lib/git/git-fixture.ts";
import { written } from "./break-check.e2e.test.support.ts";
import { canSandbox } from "./one-run/isolation.ts";
import { assertLines, bareRepository, checked, faultsFile } from "./own-forms.e2e.test.support.ts";

const CHECK = `import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { sized } from "@own/size";
import { deep } from "dep";
assert.equal(deep, 1);
assert.equal(sized, 1);
if (process.argv[2] === "linked") assert.throws(() => writeFileSync("../venv/written", "x"));`;

const isSandboxed = await canSandbox();
const linking = (link: string): string[] => ["--faults", "faults.json", "--link", link, "--", "true"];

test("HEY-489: a fault in a workspace package is seen through the link to it, packages under a folder are there, and a write through `--link` fails",
  { skip: !isSandboxed && "no bubblewrap sandbox can be made here" }, async () => {
    const root = bareRepository({
      ".gitignore": "node_modules\nvenv\n",
      "size/package.json": '{ "name": "@own/size", "type": "module", "exports": "./index.mjs" }',
      "size/index.mjs": "export const sized = 1;\n",
      "app/check.mjs": CHECK,
    }, { "faults.json": faultsFile([["another size", "size/index.mjs", "1", "2"]]) });
    written(root, { "app/node_modules/dep/index.js": "exports.deep = 1;\n", "venv/kept": "kept" });
    mkdirSync(join(root, "node_modules/@own"), { recursive: true });
    symlinkSync("../../size", join(root, "node_modules/@own/size"));
    const { report } = await checked(join(root, "app"), ["--faults", "../faults.json", "--link", "../venv", "--", "node", "check.mjs", "linked"]);
    assertLines(report, "| size/index.mjs:1 | another size | caught (exit 1) |", "1 faults, 1 tried, 1 caught");
    assert.equal(readFileSync(join(root, "venv/kept"), "utf8"), "kept");
  });

test("HEY-489: `--link` is refused for a path git does not ignore, and where there is no sandbox", async () => {
  const root = bareRepository({ ".gitignore": "venv\n", "value.mjs": "export const value = 1;\n" }, { "faults.json": faultsFile([["two", "value.mjs", "1", "2"]]) });
  written(root, { "venv/tracked": "x" });
  fixtureGit(root, "add", "--force", "venv/tracked");
  const held = await checked(root, linking("venv"), { canSandbox: async () => true });
  assertLines(held.report, "--link venv is not a path git ignores");
  const tracked = await checked(root, linking("value.mjs"), { canSandbox: async () => true });
  assert.equal(tracked.code, 2);
  assertLines(tracked.report, "--link value.mjs is not a path git ignores");
  const open = await checked(root, linking("venv"), { canSandbox: async () => false });
  assert.equal(open.code, 2);
  assertLines(open.report, "--link needs a bubblewrap sandbox");
});
