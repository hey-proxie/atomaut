import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { siblingsMiss } from "./plan-answer.ts";

const SHOWN = ["18627 links 51, 52", "A11-1200"];
const plan = (section: string): string => `# Plan\n\n## What the siblings left\n\n${section}\n\n## Paths\n`;

testEach("a plan is refused when it does not answer the siblings' leftovers", [
  { name: "no section", text: "# Plan\n\n18627 links 51, 52 applies.\n", why: /has no "## What the siblings left" section/ },
  { name: "nothing named", text: plan("Nothing here."), why: /names no place or sibling/ },
  { name: "no reason", text: plan("None is related:\n"), why: /names no place or sibling/ },
  { name: "a key that only starts like a listed one", text: plan("A11-12000 is close."), why: /names no place or sibling/ },
  { name: "a name only outside the section", text: `${plan("Nothing.")}\nA11-1200\n`, why: /names no place or sibling/ },
], ({ text, why }) => {
  assert.match(siblingsMiss([text], SHOWN) ?? "", why);
});

testEach("a plan answers by naming a place or a sibling, or by saying why none is related", [
  { name: "a place", text: plan("- `18627 links 51, 52`: the same cause.") },
  { name: "a key", text: plan("What a11-1200 left has another cause.") },
  { name: "none, with a reason", text: plan("None is related: these are all fonts.") },
  { name: "none, in bold, as an item", text: plan("- **None is related:** fonts.") },
], ({ text }) => {
  assert.equal(siblingsMiss(["# Other file\n", text], SHOWN), null);
});

test("a plan given nothing is asked nothing", () => {
  assert.equal(siblingsMiss(["# Plan\n"], []), null);
});

test("a batch planner may keep the heading its brief gave, with its ticket's key, and may put the colon outside the bold", () => {
  assert.equal(siblingsMiss(["## What the siblings left: NBF-1\n\nA11-1200 has this cause.\n"], SHOWN), null);
  assert.equal(siblingsMiss([plan("**None is related**: fonts.")], SHOWN), null);
});
