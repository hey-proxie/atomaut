import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { runNode } from "../../lib/stand-ins/canary-run-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));

/** `atomaut skill-cost` with the arguments `argv`, as a person runs it, over a Claude Code folder holding one ticket session. */
function skillCost(...argv: string[]) {
  const home = temporaryDirectory("skill-cost-command");
  const folder = join(home, "projects", "-h-tickets-worktrees-T-1");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "s1.jsonl"), JSON.stringify({ type: "assistant", message: { id: "m1", model: "claude-opus-5-6", usage: { input_tokens: 7 } } }));
  return runNode({ dir: home, env: { ...process.env, CLAUDE_CONFIG_DIR: home } }, REPOSITORY, ["src/bin.ts", "skill-cost", ...argv]);
}

test("the command reads the Claude Code folder its environment names", () => {
  const { status, output } = skillCost();
  assert.equal(status, 0, output);
  assert.match(output, /Skill cost over 1 ticket sessions: 7 units/);
});

test("the command refuses an argument it does not take, with exit 1", () => {
  const { status, output } = skillCost("--nope");
  assert.equal(status, 1, output);
  assert.match(output, /atomaut skill-cost: unknown argument --nope/);
});
