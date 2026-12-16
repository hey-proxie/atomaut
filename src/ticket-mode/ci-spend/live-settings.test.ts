// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a parser over text a test writes out
/** HEY-122: the CI budget's settings as the host file says them, parsed as the board's start parses them. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ciSettingsOf } from "./live-settings.ts";

const text = (tickets?: unknown) => JSON.stringify({ tickets });

test("HEY-122: the host file's budget and public-repository switch, and their defaults when it names neither", () => {
  assert.deepEqual(ciSettingsOf("{}"), { budget: 300, holdPublic: false });
  assert.deepEqual(ciSettingsOf(text({ ciBudgetMinutes: 0, ciHoldPublic: true })), { budget: 0, holdPublic: true });
});

test("HEY-122: a text that is no host file, and a bad value, are refused and never read as a default", () => {
  for (const bad of ["", "{", "[]", "null", "3"]) assert.throws(() => ciSettingsOf(bad), bad);
  assert.throws(() => ciSettingsOf(text("none")), /tickets/);
  assert.throws(() => ciSettingsOf(text({ ciBudgetMinutes: -1 })), /tickets\.ciBudgetMinutes/);
  assert.throws(() => ciSettingsOf(text({ ciHoldPublic: "yes" })), /tickets\.ciHoldPublic/);
});
