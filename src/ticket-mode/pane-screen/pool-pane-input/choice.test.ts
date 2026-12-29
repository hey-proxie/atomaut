import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../../lib/test-each.ts";
import { paneFixture } from "../../fixtures/pane/pane-fixtures.ts";
import { pickChoice } from "./choice.ts";

const BYPASS = paneFixture("bypass");

testEach("pickChoice moves from the selected choice to the one named, whichever way it lies", [
  { name: "the trust dialog, unnumbered", screen: paneFixture("trust"), wanted: "yes, add it", choice: "Yes, add it", keys: ["down", "enter"] },
  { name: "a selector already moved down goes back up", screen: BYPASS.replace("❯ 1.", "  1.").replace("  2.", "❯ 2."), wanted: "No", choice: "No, exit", keys: ["up", "enter"] },
  { name: "the selected choice is only pressed", screen: BYPASS, wanted: "No, exit", choice: "No, exit", keys: ["enter"] },
  { name: "a choice named by the words it begins with", screen: "Run it?\n\n ❯ 1. Yes\n   2. No, and tell Claude what to do\n\n Esc to cancel", wanted: "no", choice: "No, and tell Claude what to do", keys: ["down", "enter"] },
  { name: "a choice named whole wins over one that begins with it", screen: "Run it?\n\n ❯ 1. Yes, and don't ask again\n   2. Yes\n\n Esc to cancel", wanted: "Yes", choice: "Yes", keys: ["down", "enter"] },
], ({ screen, wanted, choice, keys }) => {
  assert.deepEqual(pickChoice(screen, wanted), { choice, keys });
});

test("a dialog that marks no selected choice is chosen from by keys alone", () => {
  const picked = pickChoice("Run it?\n\n   1. Yes\n   2. No\n\n Enter to confirm · Esc to cancel", "Yes");
  assert.ok("refusal" in picked);
  assert.match(picked.refusal, /^shows no selected choice/);
});

test("HEY-427: a number on a menu drawn without numbers picks nothing, even one it has as many choices as", () => {
  const picked = pickChoice(paneFixture("trust"), "1");
  assert.ok("refusal" in picked);
  assert.match(picked.refusal, /^has no choice matching "1"/);
});

test("HEY-427: a choice whose words are a number wins over the choice drawn with it", () => {
  assert.deepEqual(pickChoice("How many?\n\n ❯ 1. 2\n   2. 1\n\n Esc to cancel", "1"), { choice: "1", keys: ["down", "enter"] });
});
