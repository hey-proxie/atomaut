// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads AGENTS.md and a constant; nothing is spawned
/** HEY-139: an `rm` on a variable path that could be empty stops an unattended run on a safety prompt, so the guard rule is in the worker brief and in the guidance a session outside the board reads. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { STALLING_COMMANDS } from "../../ticket-mode/brief-text/brief-common.ts";

test("HEY-139: AGENTS.md says to guard a variable rm target, and names the warnings the rule prevents", () => {
  const guidance = readFileSync(new URL("../../../AGENTS.md", import.meta.url), "utf8");
  assert.ok(guidance.includes('`"${VAR:?}/…"`'), "the guarded form");
  assert.ok(guidance.includes("possibly-empty variable"), "the warning for a variable path");
  assert.ok(guidance.includes("statically-unresolvable target"), "the warning for a `*` after `cd`");
});

test("HEY-139: the brief's stalling-commands section says to guard a variable rm target", () => {
  assert.ok(STALLING_COMMANDS.includes('`rm -rf "${DIR:?}/x"`'), "the guarded form");
  assert.ok(STALLING_COMMANDS.includes("never `rm -rf $DIR/x`"), "the bare form, forbidden");
});
