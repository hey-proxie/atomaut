/**
 * HEY-675: until the board holds its starts back, a run's seams are handed on as they are, each session with its dollars.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { fakeSeams } from "../triage.test.support.ts";
import { heldBack, holdOf } from "./hold.ts";

test("a session asked with no hold gets the dollars it was handed, and one asked under a hold is not asked", async () => {
  const handed: number[] = [];
  const note = async (maxUsd: number) => {
    handed.push(maxUsd);
    return { text: "", usd: 0 };
  };
  const { seams } = fakeSeams({ judge: async (_prompt, _folder, maxUsd) => note(maxUsd), group: async (_prompt, maxUsd) => note(maxUsd) });
  let isHeld = false;
  const backed = heldBack(seams, holdOf(() => isHeld));
  await backed.judge("p", "f", 3);
  await backed.group("p", 2);
  isHeld = true;
  await backed.judge("p", "f", 1);
  assert.deepEqual(handed, [3, 2]);
});
