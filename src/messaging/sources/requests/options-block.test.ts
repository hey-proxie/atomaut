import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { parseChairmanOptions } from "./options-block.ts";

describe("the options block (done-when 2)", () => {
  test("a well-formed block is parsed into ids and labels", () => {
    const parsed = parseChairmanOptions("**BRIEF for the chairman.**\n<!-- chairman-options: A=first-publish token; B=publish by hand -->");
    assert.deepEqual(parsed, { options: [{ id: "A", label: "first-publish token" }, { id: "B", label: "publish by hand" }], problem: null });
  });

  test("a comment with no block has no options and no problem: most briefs offer no choice", () => {
    assert.deepEqual(parseChairmanOptions("**BRIEF for the chairman.** Nothing to choose."), { options: [], problem: null });
  });

  for (const [name, body, reason] of ([
    ["an entry with no equals sign", "<!-- chairman-options: A first; B=second -->", /no id/],
    ["an empty id", "<!-- chairman-options: =first -->", /no id/],
    ["an id with a space", "<!-- chairman-options: not an id=first -->", /no id/],
    ["an id over sixteen characters", `<!-- chairman-options: ${"x".repeat(17)}=first -->`, /no id/],
    ["an empty label", "<!-- chairman-options: A= -->", /needs a label/],
    ["a label over sixty-four characters", `<!-- chairman-options: A=${"y".repeat(65)} -->`, /needs a label/],
    ["a repeated id", "<!-- chairman-options: A=first; A=second -->", /twice/],
    ["an empty block", "<!-- chairman-options: -->", /empty/],
    ["two blocks", "<!-- chairman-options: A=x --> <!-- chairman-options: B=y -->", /2 chairman-options blocks/],
  ] as [string, string, RegExp][])) {
    test(`malformed (${name}): no options at all, and a reason`, () => {
      const parsed = parseChairmanOptions(body);
      assert.deepEqual(parsed.options, [], "all or nothing: one bad entry must not leave its neighbours as buttons");
      assert.match(String(parsed.problem), reason);
    });
  }
});
