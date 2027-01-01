import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { kept, NO_SANDBOX, prints, SETTINGS, stageHost, stageWorld } from "./stage.test.support.ts";
import type { Recorded } from "./stage.test.support.types.ts";
import { runStage } from "./stage.ts";

const skip = NO_SANDBOX;
const recorded = (text: string) => JSON.parse(text) as Recorded;

test("HEY-641: a named model that is refused is replaced once by the ticket's, both costs count, and the record says so", { skip }, async () => {
  const world = stageWorld();
  const asked = join(world.root, "asked.txt");
  appendFileSync(asked, "");
  const claude = `echo "$@" >> '${asked}'
case "$*" in *claude-nope*) ${prints({ is_error: true, total_cost_usd: 0.25, result: "There's an issue with the selected model (claude-nope)." })}exit 1 ;; esac
"$CLAUDE_CODE_SHELL_PREFIX" 'echo "// changed" >> "$EVAL_TREE/sum.mjs"'
${prints({})}`;
  const result = await runStage(world.request, stageHost(world, { claude, settings: () => ({ ...SETTINGS, models: ["claude-nope", "sonnet"] }) }));
  assert.equal(result.kind, "person", result.reason);
  const [first, second] = recorded(kept(world, "record.json")).programs;
  assert.deepEqual([first.end.usd, first.end.note, first.end.answer.kind], [1.25, "the model claude-nope was refused, so opus built instead", "built"]);
  assert.deepEqual([second.end.usd, second.end.note], [1, undefined]);
  const arguments_ = kept({ ...world, request: { ...world.request, folder: world.root } }, "asked.txt");
  assert.match(arguments_, /--model sonnet --effort high --max-budget-usd 3\.00/);
  assert.match(arguments_, /--model opus --effort high --max-budget-usd 2\.75/, "the retry has what the first left of its share");
});
