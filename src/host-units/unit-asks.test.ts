import { test } from "node:test";
import assert from "node:assert/strict";
import { TOOL_ENTRIES } from "./shipped-unit-texts-and-declarations.ts";
import { UNIT_MODES } from "./unit-asks.ts";

test("HEY-296: every unit template the tool ships says which modes use it, so a new unit has to choose", () => {
  const templates = TOOL_ENTRIES.filter((entry) => /\.(service|timer)\.in$/.test(entry));
  assert.deepEqual(Object.keys(UNIT_MODES).sort(), [...templates].sort());
});
