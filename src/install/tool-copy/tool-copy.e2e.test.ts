/**
 * END TO END: real checkouts compared with an installed release, with the reads the tool itself uses. The decision is in `tool-copy.test.ts`, which starts no program.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { compareWithInstalled, copyVersion } from "./tool-copy.ts";
import { real } from "./tool-copy-real.test.support.ts";

test("end to end: real checkouts are ordered against the installed release, newer, older or unknown", () => {
  const { tool, front, behind, stranger } = real();
  assert.equal(compareWithInstalled(front, { tool }).kind, "newer-or-same");
  assert.equal(compareWithInstalled(behind, { tool }).kind, "older");
  assert.equal(compareWithInstalled(stranger, { tool }).kind, "unknown");
  assert.match(copyVersion(front), /^main@[0-9a-f]{7}$/);
});
