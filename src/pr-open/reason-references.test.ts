import assert from "node:assert/strict";
import { test } from "node:test";

import { referencesInReason } from "./reason-references.ts";

test("every row a reason names is read in order: a bare `#n` has no repository, `owner/repo#n` carries its own", () => {
  assert.deepEqual(referencesInReason("a step of #7 and acme/tool#12, not all of either"), [{ repo: null, number: 7 }, { repo: "acme/tool", number: 12 }]);
});

test("a reason that names no row reads as none", () => {
  assert.deepEqual(referencesInReason("a document, which closes nothing (see 42)"), []);
});
