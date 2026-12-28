import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { test } from "node:test";

import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { briefRoleSentence, engineerBriefSentence } from "../../sessions/spawn-role-brief.ts";
import { addressed } from "../../ticket-mode/seat-prompt/delivered-text.ts";

/**
 * The path a brief sentence names: the one backtick-quoted span after "read".
 * @param sentence the brief sentence that names the path
 */
const namedPath = (sentence: string) => /read `([^`]+)`/.exec(sentence)?.[1] ?? "";

/**
 * A project root with a declaration and a roles directory holding exactly `files`.
 * @param files the role file names to write into the roles directory
 */
function fixtureRoot(files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), "wake-spawn-host-env-"));
  mkdirSync(join(root, ".agent-org/roles"), { recursive: true });
  writeFileSync(join(root, ".agent-org/project.json"), JSON.stringify({ roles: { dir: ".agent-org/roles" } }));
  for (const file of files) writeFileSync(join(root, ".agent-org/roles", file), `# ${file}\n`);
  return root;
}

test("the brief sentence for the engineer and for the orchestrator names an absolute path that exists", () => {
  const root = fixtureRoot(["engineer.md", "orchestrator.md"]);
  try {
    assertBriefSentencesName(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function assertBriefSentencesName(root: string) {
  for (const role of ["engineer", "orchestrator"]) assertRoleSentenceNamesFile(root, role);
  const relative = namedPath(engineerBriefSentence(".agent-org/roles/engineer.md"));
  assert.equal(relative, join(HOME_CHECKOUT, ".agent-org/roles/engineer.md"));
  assert.equal(namedPath(engineerBriefSentence("/elsewhere/engineer.md")), "/elsewhere/engineer.md", "an absolute one is left as given");
}

function assertRoleSentenceNamesFile(root: string, role: string) {
  const named = namedPath(briefRoleSentence(role, root));
  assert.equal(named, join(root, ".agent-org/roles", `${role}.md`), role);
  assert.ok(isAbsolute(named) && existsSync(named), `${role}: ${named} is absolute and a file`);
}

test("the prompt a spawned seat is sent carries that absolute path and no bare relative one (the negative control: the relative form is what it was)", () => {
  const prompt = addressed({ session: "engineers", prompt: "claim row 850 as `<you>`", cause: "ready-row-unclaimed" }, "worker-9",
    { spawned: { row: 850, branch: "agent/a-spawned-850", worktree: "/tmp/wt-850", launchDir: "/tmp/wt-850" } });
  const named = namedPath(prompt);
  assert.ok(isAbsolute(named) && named.endsWith("/.agent-org/roles/engineer.md"), `the prompt names ${named || "nothing"}`);
  assert.ok(existsSync(named), `${named} exists in the home project`);
  assert.doesNotMatch(prompt, /read `\.agent-org\//, "the sentence no longer begins a relative path");
});
