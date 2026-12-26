// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here reaches the network or a real `gh`: each reading is a child `node` importing the tool's modules with `HOME` pointed at a path that is not the real one, against directories this file makes in a temp directory and deletes.
 * A variable that leaked into the live tick would otherwise move its drain marker and reviewer state without a word, so a set but unusable variable is refused, never a fallback.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { COPY_MARKER, STATE_DIR_ENV } from "../../shadow-window-program.ts";
import { SHADOW_COPY_MARKER, SHADOW_STATE_DIR_ENV } from "../../host/host-config.ts";


test("the runner and the gate agree on the variable's name and the marker's", () => {
  assert.equal(STATE_DIR_ENV, SHADOW_STATE_DIR_ENV);
  assert.equal(COPY_MARKER, SHADOW_COPY_MARKER);
  assert.equal(SHADOW_STATE_DIR_ENV, "A11IGN_SHADOW_STATE_DIR", "the name #2623 done-when 6 and #2846 both spell");
});

