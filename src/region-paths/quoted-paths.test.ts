/** HEY-462: the backticked path of a Region, read through `declaredRegionFiles` and the other Region readers. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { declaredRegionFiles, standInTrackedListing, unreadRegionItems, unrecognisedRegionPaths } from "../specs/region-paths.ts";
import { quotedSection } from "./quoted-paths.ts";
import { regionPathTokens } from "./region-entries.ts";

standInTrackedListing(() => "src/a.ts\ndocs/a.md\n");

const region = (...lines: string[]) => `## Region\n\n${lines.join("\n")}\n`;
const root = { rootFiles: new Set(["README.md"]), rootDirs: ["src", "docs"] };
const declared = (...lines: string[]) => declaredRegionFiles(region(...lines), root);

test("HEY-462: a quoted path declares only itself, not a root file or a folder its words spell", () => {
  assert.deepEqual(declared("- `atomaut:docs/My README.md`"), ["atomaut:docs/My README.md"]);
  assert.deepEqual(declared("`atomaut:docs/this and Folder/`"), ["atomaut:docs/this and Folder/"]);
});

test("HEY-462: a quoted line is read in a fence or out of it, with a bullet or a note, beside plain ones", () => {
  assert.deepEqual(declared("```", "`atomaut:docs/café.md`", "atomaut:src/a.ts", "```", "* `atomaut:My File.md` (new)"),
    ["atomaut:src/a.ts", "atomaut:docs/café.md", "atomaut:My File.md"]);
});

test("HEY-462: a command, a line with no key, a glob, a dot segment and a plain path are not quoted entries", () => {
  const lines = [
    "`git diff src/a.ts`", "`docs/My File.md`", "`atomaut:docs/* File.md`", "`atomaut:docs/../My File.md`", "`atomaut:./My File.md`", "`https://example.com/x?a=1`",
    "`atomaut:src/a.ts`", "`atomaut:run -x a.ts`", "`atomaut:test the thing`", "`atomaut:café`", "the fix is in `atomaut:docs/My File.md` today",
  ];
  assert.deepEqual(quotedSection(lines.join("\n")), { entries: [], rest: lines.join("\n") });
  assert.deepEqual(declared("`git diff src/a.ts`"), ["src/a.ts"]);
  assert.deepEqual(declared("the change is in src/a.ts for now"), ["src/a.ts"]);
});

test("HEY-462: the words of a quoted path are not reported as unread or unrecognised, and it is a path token", () => {
  const body = region("- `atomaut:docs/x and src/y z.md`");
  assert.deepEqual(unrecognisedRegionPaths(body), []);
  assert.deepEqual(unreadRegionItems(body, root), []);
  assert.deepEqual(regionPathTokens(body), ["atomaut:docs/x and src/y z.md"]);
});
