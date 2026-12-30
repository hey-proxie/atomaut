/** Where the report's window opens. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { HOUR, T0 } from "../../../packaging/haiku-tier/haiku-tier.test.support.ts";
import { HAIKU_MODEL_ID } from "../../../worker-profile.ts";
import { type TraceEvent } from "../../store.ts";
import { windowStartOf } from "./report-lines.ts";

const storeTurn = (id: string, at: number, model: string) => ({ id, kind: "turn", source: "transcript", at, session: "s", row: 1, pr: null, repo: null, model });

test("the window opens at the earliest Haiku-model turn the store holds, never a Sonnet turn or another kind of event", () => {
  const held = [storeTurn("a", T0 + 3 * HOUR, HAIKU_MODEL_ID), storeTurn("b", T0 + HOUR, HAIKU_MODEL_ID), storeTurn("c", T0, "claude-sonnet-5-5"), { ...storeTurn("d", T0 - HOUR, HAIKU_MODEL_ID), kind: "compaction" }];
  assert.equal(windowStartOf(held as unknown as TraceEvent[]), T0 + HOUR);
  assert.equal(windowStartOf([held[2]] as unknown as TraceEvent[]), null);
  assert.equal(windowStartOf([]), null);
});
