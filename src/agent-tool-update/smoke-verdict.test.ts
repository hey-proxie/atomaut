import assert from "node:assert/strict";
import { test } from "node:test";

import { judgeSmoke, plainDialogOnScreen } from "./smoke-verdict.ts";
import { TRUST } from "./trust-fixture.ts";

const PROMPT = "OpenAI Codex\n\n› Ask Codex to do anything\n\n  ? for shortcuts";

test("the screen check: a dialog outranks a start that reported ready, and an ordinary screen is not one", () => {
  assert.equal(judgeSmoke("reviewer", { opened: true, started: true, pane: TRUST }, plainDialogOnScreen).status, "dialog");
  assert.equal(judgeSmoke("reviewer", { opened: true, started: true, pane: PROMPT }, plainDialogOnScreen).status, "prompt");
  assert.equal(judgeSmoke("reviewer", { opened: true, started: false, pane: "starting...", why: "timed out" }, plainDialogOnScreen).status, "not-ready");
  assert.equal(judgeSmoke("reviewer", { opened: true, started: true, pane: null }, plainDialogOnScreen).status, "unread");
  assert.equal(plainDialogOnScreen("On branch main\nnothing to commit, working directory clean\n› "), null);
  assert.equal(plainDialogOnScreen("Update available! 0.162.1 -> 0.163.0\n  1. Update now\n  2. Skip\nPress enter to continue"), "an update prompt");
  assert.equal(plainDialogOnScreen("Overwrite file? [y/n]"), "a confirmation prompt");
});
