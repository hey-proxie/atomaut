/**
 * HEY-81: the tree-wide guard discovery and the installed tool's imports see the code after a comment marker in a string, the import graph no longer reads a comment that follows a
 * backtick in a regex, and no guard keeps a comment stripper of its own. The readers that reach `gh` are in `blank-comments-gh-readers.test.ts`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { loadSources, readImportsOf } from "../../../scripts/rstest/import-graph.ts";
import { afterGlobString, tree } from "./blank-comments-fixtures.ts";
import { toolImports } from "./installed-tool-imports.ts";
import { importedNamesFor, localImports } from "../local-import-closure.ts";
import { doesDeclareTreeWideGuard } from "../guards/tree-wide-guard-org-side.ts";

test("the tree-wide guard discovery reads the marker's call after a /* in a string", () => {
  const marker = 'import { x } from "@hey-proxie/toolchain/lib/tree-wide-guard";';
  // eslint-disable-next-line unicorn/no-useless-template-literals -- the split spelling keeps this fixture from holding the text the repository scanner reads as a real call or import, so the template is not useless
  assert.equal(doesDeclareTreeWideGuard(`${marker}\n${afterGlobString(`declareTreeWide${"Guard"}();`)}`), true);
});

test("the installed tool's imports are read after a /* in a string", () => {
  const specifier = "atomaut/src/reached.ts";
  // eslint-disable-next-line unicorn/no-useless-template-literals -- the split spelling keeps this fixture from holding the text the repository scanner reads as a real call or import, so the template is not useless
  const root = tree({ "entry.ts": afterGlobString(`import { reached } fr${"om"} "${specifier}";`), [`node_modules/${specifier}`]: "" });
  assert.deepEqual(toolImports(join(root, "entry.ts")), [{ target: join(root, "node_modules", specifier), names: ["reached"] }]);
});

// eslint-disable-next-line unicorn/no-useless-template-literals -- the split spelling keeps this fixture from holding the text the repository scanner reads as a real call or import, so the template is not useless
const JSX_TEXT_ABOVE_IMPORT = `const p = <p>press \` to open</p>;\n// a \` then /*\nimport { reached } fr${"om"} "./reached.ts";\n/** doc */\n`;

test("the import walk reads an import written below JSX text that holds a backtick, in a .tsx and a .jsx file (HEY-99)", () => {
  const root = tree({ "reached.ts": "", "view.tsx": JSX_TEXT_ABOVE_IMPORT, "view.jsx": JSX_TEXT_ABOVE_IMPORT });
  const target = join(root, "reached.ts");
  for (const view of [join(root, "view.tsx"), join(root, "view.jsx")]) {
    assert.deepEqual(localImports(view), [target]);
    assert.deepEqual(importedNamesFor(view, target), ["reached"]);
  }
});

test("the import walk reads a .ts file's type assertion as no element, so a closing tag named in a comment ends nothing (HEY-99)", () => {
  // eslint-disable-next-line unicorn/no-useless-template-literals -- the split spelling keeps this fixture from holding the text the repository scanner reads as a real call or import, so the template is not useless
  const source = `const a = <any>x;\n// </any> import { reached } fr${"om"} "./reached.ts";\n`;
  const root = tree({ "reached.ts": "", "view.ts": source });
  assert.deepEqual(localImports(join(root, "view.ts")), []);
  assert.deepEqual(importedNamesFor(join(root, "view.ts"), join(root, "reached.ts")), []);
});

test("the import graph reads no path from a comment that follows a backtick in a regex", () => {
  const root = tree({ "other.ts": "", "entry.ts": "const tick = /`/;\n// see \"./other.ts\"\nconst later = `x`;\n" });
  assert.deepEqual(readImportsOf(root, loadSources(root, ["entry.ts"])[0]), []);
});

test("the import graph reads an import written below JSX text that holds a backtick, in a .tsx and a .jsx file (HEY-128)", () => {
  const root = tree({ "reached.ts": "", "view.tsx": JSX_TEXT_ABOVE_IMPORT, "view.jsx": JSX_TEXT_ABOVE_IMPORT });
  for (const view of ["view.tsx", "view.jsx"]) assert.deepEqual(readImportsOf(root, loadSources(root, [view])[0]), ["reached.ts"], view);
});

test("the import graph reads a .ts file's type assertion as no element, so a closing tag named in a comment ends nothing (HEY-128)", () => {
  // eslint-disable-next-line unicorn/no-useless-template-literals -- the split spelling keeps this fixture from holding the text the repository scanner reads as a real call or import, so the template is not useless
  const root = tree({ "reached.ts": "", "view.ts": `const a = <any>x;\n// </any> import { reached } fr${"om"} "./reached.ts";\n` });
  assert.deepEqual(readImportsOf(root, loadSources(root, ["view.ts"])[0]), []);
});

/** The guards that stripped comments with a regex of their own, which took a `/*` or a `//` that opened no comment for one and dropped the code after it. */
const GUARDS_THAT_HAD_THEIR_OWN = [
  "../../packaging/board/board-document-chrome-resolver.test.ts",
  "../../packaging/board/board-status-health.test.ts",
  "../../packaging/metrics/conflict-metrics.test.ts",
  "../../packaging/org-health/org-health.test.ts",
  "../../packaging/org-retro/org-retro.test.ts",
  "../../packaging/queue-table/queue-table.test.ts",
  "../../packaging/work-gate-source/work-gate-size.test.ts",
];
/** A `.replace` whose pattern starts at a comment opener, written as source. */
const OWN_STRIPPER = /\.replace\(\/\\\/(\\\*|\\\/)/;

test("no guard that had a comment stripper of its own has one again", () => {
  for (const path of GUARDS_THAT_HAD_THEIR_OWN) assert.doesNotMatch(readFileSync(new URL(path, import.meta.url), "utf8"), OWN_STRIPPER, path);
});
