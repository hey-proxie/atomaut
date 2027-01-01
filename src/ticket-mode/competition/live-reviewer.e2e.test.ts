import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { kept, NO_SANDBOX, prints, stageHost, stageWorld } from "./stage.test.support.ts";
import type { Recorded } from "./stage.test.support.types.ts";
import { runStage } from "./stage.ts";

/** A program of the first round: of 8 dollars, a quarter for 2 reviewers in 2 rounds of 3 programs each. */
const FIRST_ROUND_SHARE = /--tools +--settings .*--model opus --effort high --max-budget-usd 0\.1666$/;

test("HEY-641: a live reviewer is given no tool, its share of maxUsd and its question on its input, and its cost is counted", { skip: NO_SANDBOX }, async () => {
  const world = stageWorld();
  const asked = join(world.root, "asked.txt");
  const claude = `case "$*" in
*"--tools Bash"*) "$CLAUDE_CODE_SHELL_PREFIX" 'echo "// changed $EVAL_TREE" >> "$EVAL_TREE/sum.mjs"'; ${prints({})};;
*) echo "$PWD $*" >> '${asked}'
  case "$(cat)" in *"Review each one"*) ${prints({ result: '{"findings":[]}', total_cost_usd: 0.2, usage: { input_tokens: 7, output_tokens: 3 } })};; *) ${prints({ result: "ANSWER: tie", total_cost_usd: 0.1 })};; esac ;;
esac`;
  const result = await runStage(world.request, stageHost(world, { claude }));
  assert.match(result.reason, /candidates/);
  const programs = (JSON.parse(kept(world, "record.json")) as Recorded).programs.filter(({ key }) => key.startsWith("review"));
  assert.deepEqual(programs.map(({ end }) => end.usd.toFixed(2)), ["0.40", "0.40"]);
  const arguments_ = kept({ ...world, request: { ...world.request, folder: world.root } }, "asked.txt").trim().split("\n");
  assert.equal(arguments_.length, 6);
  for (const line of arguments_) assert.match(line, FIRST_ROUND_SHARE);
  assert.equal(new Set(arguments_.map((line) => line.split(" ", 1)[0])).size, 6, "each program starts in a folder of its own");
});
