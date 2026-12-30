/** Tests of `origin-reads.ts`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { commitTo,memoryRows } from "../packaging/row-reachability/row-git-memory.test.support.ts";
import { standInRootListing } from "../region-paths/root-file-reading.ts";
import { standInTrackedListing } from "../specs/region-paths.ts";
import { onMain, proveOriginMainReadable, refsCarryingSymbol,symbolOnMain } from "./origin-reads.ts";

standInTrackedListing(() => "docs/guide.md\nelsewhere.mjs\n");

standInRootListing(() => `100644 blob ${"0".repeat(40)}\telsewhere.mjs\n`);

/** A git runner whose every command fails, as an unreadable `origin/main` does. */
const throwing = () => { throw new Error("fatal: bad revision"); };

test("#772: `onMain` THROWS when `origin/main` cannot be read -- it never reports the path absent", () => {
  assert.throws(() => onMain("packages/lab/src/dataset-paths.mjs", { run: throwing }), /bad revision/,
    "an unreadable origin/main must reach main()'s CANNOT_ASK path, never `return false` -- `cat-file -e` "
    + "gives 128 for a missing PATH and a missing REVISION alike, so `false` here would report the whole "
    + "Region unlanded");
});

test("#772: proving `origin/main` is DRIVEN -- a `rev-parse` that fails must reach CANNOT_ASK", () => {
  assert.throws(() => proveOriginMainReadable({ run: () => { throw new Error("fatal: bad revision"); } }),
    /bad revision/, "an unreadable origin/main must throw out to main()'s CANNOT_ASK path");
  assert.doesNotThrow(() => proveOriginMainReadable({ run: () => "abc123" }),
    "and a readable one must not -- the guard is a refusal, not a wall");
});

test("a symbol only the checked-out commit holds is not on main", () => {
  const rows = memoryRows();
  commitTo(rows, "local.mjs", "export const onlyLocal = true;\n");
  assert.equal(symbolOnMain("onlyLocal", { run: rows.run }), false);
});

/** A git runner that fails with exit status 128, as a revision that cannot be read does. */
const unreadable = () => { throw Object.assign(new Error("fatal: bad revision"), { status: 128 }); };

test("a main that cannot be searched throws, and never reads as the symbol absent", () => {
  assert.throws(() => symbolOnMain("anySymbol", { run: unreadable }), /bad revision/);
});

test("a branch that cannot be searched throws, and never reads as not carrying the symbol", () => {
  const rows = memoryRows();
  assert.throws(() => refsCarryingSymbol("anySymbol", ["nothing"], { run: rows.run }), /exit 128/);
});
