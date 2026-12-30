import assert from "node:assert/strict";
import { test } from "node:test";

import type { StringAnswer } from "../agents/herdr-agents.types.ts";
import { closedNoteAsync } from "./close-workspace.ts";
import { scripted } from "./scripted-herdr.test.support.ts";

const CLOSED = " -- the workspace it opened (w7) was closed";
const NOT_CLOSED = " -- AND the workspace it opened (w7) could NOT be closed (busy): close it by hand, or that role reads `unknown` to every tick and is never woken again";

for (const [name, answer, note] of [["a workspace that closes", () => "{}", CLOSED], ["a workspace that will not close", () => { throw new Error("busy"); }, NOT_CLOSED]] as [string, StringAnswer, string][]) {
  test(`closedNoteAsync words ${name}, and closes it in the session it was opened in`, async () => {
    const herdr = scripted(answer);
    assert.equal(await closedNoteAsync(herdr.later, "w7", { session: "tickets" }), note);
    assert.deepEqual(herdr.calls, [["--session", "tickets", "workspace", "close", "w7"]]);
  });
}
