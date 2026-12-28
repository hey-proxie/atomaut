import assert from "node:assert/strict";
import { test } from "node:test";

import { claudeArguments } from "./retro-job.ts";

test("HEY-481: the retro job never resumes a session", () => {
  const made = claudeArguments();
  assert.deepEqual([made.includes("-p"), made.includes("--no-session-persistence")], [true, true]);
  assert.deepEqual(made.filter((argument) => ["--resume", "-r", "--continue", "-c"].includes(argument)), []);
});
