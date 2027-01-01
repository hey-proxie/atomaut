import assert from "node:assert/strict";
import { test } from "node:test";

import { NO_SANDBOX, prints, stageHost, stageWorld } from "./stage.test.support.ts";
import { runStage } from "./stage.ts";

test("HEY-641: one builder lost to its provider leaves the other to win, and no reviewer is asked", { skip: NO_SANDBOX }, async () => {
  const claude = `case "$*" in */builds/a/*) ${prints({ is_error: true, result: "API Error: 529 Overloaded" })}exit 1 ;; esac
"$CLAUDE_CODE_SHELL_PREFIX" 'echo "// changed" >> "$EVAL_TREE/sum.mjs"'
${prints({})}`;
  const world = stageWorld();
  let reviews = 0;
  const reviewer = () => Promise.resolve({ said: null, usd: ++reviews, tokens: 0 });
  const result = await runStage(world.request, stageHost(world, { claude, reviewer }));
  assert.deepEqual([result.kind, result.kind === "winner" && result.candidate, reviews], ["winner", "b", 0]);
});
