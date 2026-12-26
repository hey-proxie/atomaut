/** HEY-439: the names of break-check's scopes */
import assert from "node:assert/strict";
import { test } from "node:test";
import { scopeNameOf } from "./scope-name.ts";

test("HEY-439: a scope of a ticket's run is named after the run, and any other after break-check", () => {
  const run = { since: 5, pid: 12 };
  assert.equal(scopeNameOf({ ...run, unit: "the-run" }, 3), "the-run-cmd-5123-break-check.scope");
  assert.equal(scopeNameOf({ ...run, unit: undefined }, 3), "atomaut-break-check-12-3.scope");
});
