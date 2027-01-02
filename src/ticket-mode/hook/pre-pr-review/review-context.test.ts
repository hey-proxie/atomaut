/**
 * HEY-678: what a later review is to read reaches the model: Claude Code shows it nothing an allowed call writes to stderr.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { sayResult } from "../../hook.ts";

test("HEY-678: an allowed call's context is written to stdout in the shape a PreToolUse hook answers with, and none is written without one", () => {
  const written: string[] = [];
  const { write } = process.stdout;
  process.stdout.write = (text) => {
    written.push(String(text));
    return true;
  };
  sayResult({ code: 0, say: [], context: "read this" });
  sayResult({ code: 0, say: [] });
  process.stdout.write = write;
  assert.deepEqual(written.map((text) => JSON.parse(text) as unknown), [{ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: "read this" } }]);
});
