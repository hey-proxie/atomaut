import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { HOME_CHECKOUT } from "../project/project-config.ts";
import { addressed } from "../ticket-mode/seat-prompt/delivered-text.ts";
import { briefRoleSentence, engineerBriefSentence, SPAWN_BRIEF_ROLES } from "./spawn-role-brief.ts";
import type { SpawnOverrides } from "./spawn-role-brief.types.ts";

const ORDER = { session: "engineers", prompt: "claim row 1 as `<you>`", cause: "ready-row-unclaimed" };
const SPAWNED = { row: 828, branch: "agent/a-spawned-seat-828", worktree: "/tmp/wt-828", launchDir: "/tmp/wt-828" };
const spawn = (extra: SpawnOverrides = {}) => addressed(ORDER, "worker-9", { spawned: SPAWNED, ...extra });

/**
 * The sentence the engineer's brief has, as a literal. The brief is named by its ABSOLUTE path under `root` (the home project's by default),
 * never relative to the worktree.
 * @param root the project root the brief's path is under
 */
const mainSentenceAt = (root: string) => `Before you start, read \`${root}/.agent-org/roles/engineer.md\`: the resource ban, the acceptance standard and `
  + "the habits every engineer is held to. Nothing else tells you them.";
const MAIN_SENTENCE = mainSentenceAt(HOME_CHECKOUT);

/** A project root with a declaration and a roles directory holding exactly `files`. */
function fixtureRoot(files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), "spawn-role-brief-"));
  mkdirSync(join(root, ".agent-org/roles"), { recursive: true });
  writeFileSync(join(root, ".agent-org/project.json"), JSON.stringify({ roles: { dir: ".agent-org/roles" } }));
  for (const file of files) writeFileSync(join(root, ".agent-org/roles", file), `# ${file}\n`);
  return root;
}

test("the default is the engineer's, and its sentence is the text at origin/main, byte for byte", () => {
  assert.ok(Buffer.byteLength(MAIN_SENTENCE) > 100, "the pinned sentence is not empty, so an empty sentence cannot pass");
  assert.equal(engineerBriefSentence(".agent-org/roles/engineer.md"), MAIN_SENTENCE);
  assert.equal(briefRoleSentence(), MAIN_SENTENCE);
  assert.equal(briefRoleSentence("engineer"), MAIN_SENTENCE);
  assert.equal(spawn(), spawn({ briefRole: "engineer" }));
  assert.ok(spawn().includes(`\n\n${MAIN_SENTENCE}`), "the prompt carries the pinned sentence");
});

test("briefRole: orchestrator names orchestrator.md and not engineer.md; the default names engineer.md (the pair is not vacuous)", () => {
  const orchestrator = spawn({ briefRole: "orchestrator" });
  assert.match(orchestrator, /roles\/orchestrator\.md/);
  assert.doesNotMatch(orchestrator, /engineer\.md/);
  assert.match(spawn(), /roles\/engineer\.md/, "the negative control: without the option the prompt does name engineer.md");
  assert.doesNotMatch(spawn(), /orchestrator\.md/);
  assert.deepEqual([...SPAWN_BRIEF_ROLES], ["engineer", "orchestrator", "ceo"]);
  assert.ok(Object.isFrozen(SPAWN_BRIEF_ROLES));
});

test("a role outside the list, a path and the empty string each throw, naming the role and the list", () => {
  for (const role of ["product-manager", "reviewer", "", "../engineer"]) {
    assert.throws(() => spawn({ briefRole: role }), (error: Error) =>
      error.message.includes(JSON.stringify(role)) && error.message.includes("engineer, orchestrator, ceo"), `addressed: ${JSON.stringify(role)}`);
    assert.throws(() => briefRoleSentence(role), (error: Error) => error.message.includes(JSON.stringify(role)), `briefRoleSentence: ${JSON.stringify(role)}`);
  }
});

test("a listed role whose brief file is absent throws, naming the path; the present one does not", () => {
  const root = fixtureRoot(["engineer.md"]);
  try {
    assertBriefAnswersOnceWritten(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function assertBriefAnswersOnceWritten(root: string) {
  const wanted = join(root, ".agent-org/roles/orchestrator.md");
  assert.throws(() => briefRoleSentence("orchestrator", root), (error: Error) => error.message.includes(wanted));
  assert.equal(briefRoleSentence("engineer", root), mainSentenceAt(root), "the positive control: the engineer's file is there, so it answers");
  writeFileSync(wanted, "# orchestrator\n");
  assert.match(briefRoleSentence("orchestrator", root), /\.agent-org\/roles\/orchestrator\.md/, "and once the file exists the same call answers");
}

test("the standing-seat branch is byte-identical with and without the option", () => {
  const without = addressed(ORDER, "worker-6", { engineers: ["worker-6"] });
  assert.match(without, /roles\/engineer\.md/, "the positive control: a standing engineer is briefed");
  for (const briefRole of ["orchestrator", "engineer", "ceo"]) {
    assert.equal(addressed(ORDER, "worker-6", { engineers: ["worker-6"], briefRole }), without, briefRole);
  }
});
