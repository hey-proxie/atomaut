import assert from "node:assert/strict";
import { test } from "node:test";

import type { StringAnswer } from "../agents/herdr-agents.types.ts";
import { closedNote, closedNoteAsync } from "./close-workspace.ts";
import { scripted } from "./scripted-herdr.test.support.ts";

for (const [name, answer] of [["a workspace that closes", () => "{}"], ["a workspace that will not close", () => { throw new Error("busy"); }]] as [string, StringAnswer][]) {
  test(`closedNoteAsync words ${name} as closedNote does`, async () => {
    const sync = scripted(answer);
    const later = scripted(answer);
    assert.equal(await closedNoteAsync(later.later, "w7", { session: "tickets" }), closedNote(sync.sync, "w7", { session: "tickets" }));
    assert.deepEqual(later.calls, sync.calls);
  });
}
