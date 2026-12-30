import assert from "node:assert/strict";
import { test } from "node:test";

import { codexFeatureDefaults } from "./feature-defaults.ts";
import { CLI_FEATURES } from "./printed-features.test.support.ts";

test("#4437: `features list` is read from the LAST column, the stage being one or two words", () => {
  const defaults = codexFeatureDefaults(`${CLI_FEATURES}\nnot a feature row at all here\nheader only\n`);
  assert.equal(defaults.get("agent_message_board"), false, "`under development` is two tokens");
  assert.equal(defaults.get("shell_tool"), true);
  assert.equal(defaults.get("guardianv2.thread_context"), true);
  assert.equal(defaults.size, 8);
});
