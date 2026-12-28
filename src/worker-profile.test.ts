/**
 * This file is pure: it makes no network call, reads no clock and touches no files.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { modelRefusal } from "./agents/agent-kinds.ts";
import { agentArguments, EFFORTS } from "./worker-profile.ts";

test("the effort vocabularies are per product, and opencode's is the one entry 'none': thinking is the model's, in its #variant", () => {
  assert.deepEqual([...EFFORTS.opencode], ["none"]);
  assert.deepEqual(Object.keys(EFFORTS), ["claude", "codex", "opencode"]);
});

test("an opencode worker is started with --auto and nothing else -- the one documented, measured never-stop-to-ask flag", () => {
  assert.deepEqual(agentArguments({ kind: "opencode", model: "local/qwen3-coder-30b", effort: "none" }), ["--auto"]);
  assert.notDeepEqual(agentArguments({ kind: "codex", model: "gpt-5.6-luna", effort: "high" }), ["--auto"], "the control: codex keeps its own spelling");
});

test("modelRefusal: an opencode model is provider/model[#variant] as `opencode models` prints them, and a claude alias is refused for it", () => {
  assert.equal(modelRefusal("opencode", "local/qwen3-coder-30b"), null);
  assert.equal(modelRefusal("opencode", "provider/model#high"), null, "the variant spelling `opencode run` documents");
  assert.equal(modelRefusal("opencode", "openrouter/anthropic/claude-sonnet-4"), null, "the model half may hold further slashes");
  assert.equal(modelRefusal("opencode", "ollama/qwen3:32b"), null, "and colons");
  assert.equal(modelRefusal("opencode", "ollama/qwen3:32b#thinking"), null, "a variant after them");
  assert.equal(modelRefusal("opencode", "my_provider.llm/model_v2"), null, "dots and underscores in the provider");
  assert.match(modelRefusal("opencode", "provider/") ?? "", /not an opencode model/, "an empty model half is still refused");
  assert.match(modelRefusal("opencode", " provider/model") ?? "", /not an opencode model/, "and a leading space");
  assert.match(modelRefusal("opencode", "haiku") ?? "", /not an opencode model/);
  assert.match(modelRefusal("opencode", "Sonnet") ?? "", /not an opencode model/);
  assert.equal(modelRefusal("codex", "gpt-5.6-luna"), null, "codex keeps its existing shape-free behaviour");
  assert.equal(modelRefusal("claude", "sonnet"), null, "claude's alias check stays in profileFor");
});

test("a codex reviewer keeps its workspace-write bytes byte for byte; a codex ENGINEER -- a spawn with a claimed tree -- gets danger-full-access, the measured posture that commits and reaches the network", () => {
  const codex = { kind: "codex", model: "gpt-5.6-luna", effort: "high" };
  const reviewer = ["-m", "gpt-5.6-luna", "-c", 'model_reasoning_effort="high"', "-c", 'approval_policy="never"', "-c", 'sandbox_mode="workspace-write"'];
  assert.deepEqual(agentArguments(codex), reviewer, "no launch: today's bytes");
  assert.deepEqual(agentArguments(codex, {}), reviewer, "an empty launch: the same bytes");
  assert.deepEqual(agentArguments(codex, { claimedWorktree: "/clone/wt" }),
    ["-m", "gpt-5.6-luna", "-c", 'model_reasoning_effort="high"', "-c", 'approval_policy="never"', "-c", 'sandbox_mode="danger-full-access"'],
    "a claimed tree is what marks the engineer: workspace-write cannot git add ANYWHERE on codex-cli 0.163.0 (measured 2026-12-06, see the branch's comment)");
  const claude = { kind: "claude", model: "sonnet", effort: "high" };
  assert.deepEqual(agentArguments(claude, { claimedWorktree: "/clone/wt" }), agentArguments(claude), "claude ignores it");
  assert.deepEqual(agentArguments({ kind: "opencode", model: "local/x", effort: "none" }, { claimedWorktree: "/clone/wt" }), ["--auto"], "opencode ignores it");
});
