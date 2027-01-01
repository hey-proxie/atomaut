import assert from "node:assert/strict";
import { test } from "node:test";

import { within } from "./settled-reads.ts";

test("HEY-660: a late read says how long this process was itself held, and blames no thread", async () => {
  const late = within(new Promise(() => {}), 500);
  setTimeout(() => {
    const until = performance.now() + 700;
    while (performance.now() < until);
  }, 150);
  await assert.rejects(late, (error: Error) => {
    const held = /^no answer within 0\.5 s \(this process was itself held for (\d+\.\d) s of that time\)$/.exec(error.message)?.[1];
    assert.ok(Number(held) >= 0.5, error.message);
    return true;
  });
});
