// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git runs only in repositories this file builds in a temporary directory; nothing reaches the network, `gh` or the real home
/**
 * END TO END: real checkouts compared with an installed release, with the reads the tool itself uses. The decision is in `tool-copy.test.ts`, which starts no program.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { real } from "./tool-copy-real.test.support.ts";
import { compareWithInstalled, copyVersion } from "./tool-copy.ts";

test("end to end: real checkouts are ordered against the installed release, newer, older or unknown", () => {
  const { tool, front, behind, stranger } = real();
  assert.equal(compareWithInstalled(front, { tool }).kind, "newer-or-same");
  assert.equal(compareWithInstalled(behind, { tool }).kind, "older");
  assert.equal(compareWithInstalled(stranger, { tool }).kind, "unknown");
  assert.match(copyVersion(front), /^main@[0-9a-f]{7}$/);
});
