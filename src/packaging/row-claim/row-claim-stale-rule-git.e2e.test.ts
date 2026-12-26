// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every command here is `git`, in a throwaway repository this test creates and deletes.
/**
 * THE CONTRACT OF `row-claim-stale-rule-memory.ts`: one history and one list of questions, asked of a real repository and of the in-memory one.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import type { GitRunner } from "./row-claim-stale-rule-fixture.types.ts";
import { setRef, syntheticRepository } from "./row-claim-stale-rule-fixture.ts";
import type { Answer } from "./row-claim-stale-rule-git.e2e.types.ts";
import { memoryRuleRepository } from "./row-claim-stale-rule-memory.ts";
import type { RuleRepository } from "./row-claim-stale-rule-memory.types.ts";

const RULE = "src/row-claim/rule.ts";
const SPEC = ["src/row-claim.ts", "src/row-claim/"];

const asked = (run: GitRunner, commandArguments: string[]): Answer => {
  try {
    return { out: run(commandArguments).trim() };
  } catch (error) {
    void error;
    return { refused: true };
  }
};

/**
 * A release, a move of the rule on origin/main beyond it, and a commit of the checkout's own on a fork from the first commit.
 * @param repository the repository the history is made in
 */
function history(repository: Pick<RuleRepository, "commit" | "setRef" | "detach" | "tag">): void {
  const base = repository.commit("src/row-claim.ts", "one\n");
  const released = repository.commit(RULE, "released\n");
  repository.tag(released, "v1.0.0");
  repository.tag(base, "v0.9.0-rc1");
  repository.setRef("refs/remotes/origin/main", repository.commit("docs/a.md", "a\n"));
  repository.detach(base);
  repository.commit("src/row-claim/own.ts", "mine\n");
}

const QUESTIONS = [
  ["ls-files", "--", ...SPEC],
  ["ls-files", "--", "src/nothing.ts"],
  ["tag", "--list"],
  ["rev-list", "--count", "HEAD..refs/tags/v1.0.0", "--", ...SPEC],
  ["rev-list", "--count", "refs/tags/v1.0.0..HEAD", "--", ...SPEC],
  ["rev-list", "--count", "HEAD..origin/main", "--", ...SPEC],
  ["rev-list", "--count", "HEAD..refs/tags/v9.9.9", "--", ...SPEC],
  ["diff", "--no-renames", "--name-only", "HEAD...refs/tags/v1.0.0", "--", ...SPEC],
  ["diff", "--no-renames", "--name-only", "refs/tags/v1.0.0...origin/main", "--", ...SPEC],
  ["diff", "--no-renames", "--name-only", "HEAD...origin/nothing", "--", ...SPEC],
];

const real = syntheticRepository();
after(() => rmSync(real.root, { recursive: true, force: true }));
const git: GitRunner = (commandArguments) => execFileSync("git", commandArguments, { cwd: real.root, encoding: "utf8", env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"] });
history({ commit: real.commit, setRef: (ref, sha) => setRef(real.root, ref, sha),
  detach: (sha) => void git(["checkout", "--quiet", "--detach", sha]), tag: (sha, name) => void git(["tag", name, sha]) });
const memory = memoryRuleRepository();
history(memory);

test("the in-memory rule repository answers every question as git does", () => {
  for (const question of QUESTIONS) assert.deepEqual(asked(memory.run, question), asked(git, question), question.join(" "));
});

test("it refuses a question it does not know, by name", () => {
  assert.throws(() => memory.run(["status", "--porcelain"]), /does not know `git status --porcelain`/);
});
