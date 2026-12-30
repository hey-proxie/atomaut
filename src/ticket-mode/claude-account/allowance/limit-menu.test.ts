import assert from "node:assert/strict";
import { test } from "node:test";

import { MENU, MIN, RESET, SAID, T0 } from "../allowance-fixture.ts";
import { isShowingLimitMenu, spentOnLimitMenu } from "./limit-menu.ts";

test("A11-434: the limit menu is told from other dialogs by both of its option lines; a menu whose message scrolled away holds an hour, or as long as its hold says", () => {
  assert.equal(isShowingLimitMenu(MENU), true);
  assert.equal(isShowingLimitMenu("Do you want to proceed?\n ❯ 1. Yes\n   2. No"), false);
  const scrolled = MENU.split("\n").slice(1).join("\n");
  assert.deepEqual(spentOnLimitMenu(scrolled, T0), { text: "Claude Code's limit menu", until: T0 + 60 * MIN });
  assert.equal(spentOnLimitMenu(scrolled, T0 + 30 * MIN, { until: RESET, text: SAID, since: T0 })?.until, RESET);
  assert.equal(spentOnLimitMenu("idle at a prompt", T0), null);
});

test("A11-434: a short-form reset read from the pane after it has passed keeps the reset the run was held with, not the next day's", () => {
  const held = { until: RESET, text: SAID, since: T0 };
  assert.equal(spentOnLimitMenu(MENU, RESET + 5 * MIN, held)?.until, RESET);
  assert.equal(spentOnLimitMenu(MENU, RESET + 5 * MIN)?.until, RESET + 24 * 60 * MIN, "read cold, the same words name tomorrow's 2pm");
});
