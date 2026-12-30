import assert from "node:assert/strict";
import { test } from "node:test";

import { BACKGROUND_WAIT_MS } from "../../board-view/waits/wait-deadline.ts";
import { transcriptLiveUntil } from "./run-waiting.ts";

test("HEY-126: a transcript's live work counts until the note's `until`, else BACKGROUND_WAIT_MS after the note, else after the idle clock, and is unbounded before there is a clock", () => {
  const at = 1000;
  const note = { reason: "r", at };
  assert.equal(transcriptLiveUntil({ working: { ...note, until: 5000 }, idleSince: 9 }), 5000);
  assert.equal(transcriptLiveUntil({ working: note, idleSince: 9 }), at + BACKGROUND_WAIT_MS);
  assert.equal(transcriptLiveUntil({ idleSince: 2000 }), 2000 + BACKGROUND_WAIT_MS);
  assert.equal(transcriptLiveUntil({}), Infinity);
});
