// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- a throwaway local git repository; nothing reaches `gh`, the fleet or the network
/**
 * (4) of `flag-switch-ledger.test.ts`, agent-org#1135: the merge date is the first-parent merge that added the key, with its pull request number; break: drop `--first-parent` -- the branch commit is found first, whose subject names no pull request.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mergeOf } from "../../flags/flag-switch-ledger.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

const FLAG = (name: string, key: string, file = "src/x.ts") => ({ name, key, file });

test("(4) the merge date is the first-parent merge that added the key, with its pull request, and not the branch commit under it", () => {
  const repository = temporaryDirectory("flag-switch-ledger-git-");
  const git = (when: string, ...commandArguments: string[]) => execFileSync("git", commandArguments, { cwd: repository, encoding: "utf8", env: sandboxGitEnvironment({ GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid",
    GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" }) });
  git("2026-10-01T00:00:00+0000", "init", "-q", "-b", "main");
  mkdirSync(join(repository, "src"));
  writeFileSync(join(repository, "src/f.ts"), "export const OTHER = 1;\n");
  git("2026-10-01T00:00:00+0000", "add", ".");
  git("2026-10-01T00:00:00+0000", "commit", "-q", "-m", "first");
  git("2026-10-02T00:00:00+0000", "checkout", "-q", "-b", "agent/the-flag");
  writeFileSync(join(repository, "src/f.ts"), 'export const OTHER = 1;\nexport const NEW_FLAG = "rows.newThing";\n');
  git("2026-10-02T00:00:00+0000", "commit", "-q", "-am", "add the flag");
  git("2026-10-03T00:00:00+0000", "checkout", "-q", "main");
  writeFileSync(join(repository, "src/g.ts"), "export const UNRELATED = 1;\n");
  git("2026-10-03T00:00:00+0000", "add", ".");
  git("2026-10-03T00:00:00+0000", "commit", "-q", "-m", "unrelated");
  git("2026-10-12T08:00:00+0000", "merge", "-q", "--no-ff", "agent/the-flag", "-m", "Merge pull request #42 from a11ign/agent/the-flag");
  writeFileSync(join(repository, "src/f.ts"), 'export const OTHER = 1;\nexport const NEW_FLAG = "rows.newThing"; // reworded\n');
  git("2026-10-13T00:00:00+0000", "commit", "-q", "-am", "reword");
  assert.deepEqual(mergeOf(FLAG("NEW_FLAG", "rows.newThing", "src/f.ts"), { toolRoot: repository }), { mergedAt: "2026-10-12T08:00:00Z", pr: 42 });
  assert.deepEqual(mergeOf(FLAG("NEW_FLAG", "rows.noSuchKey", "src/f.ts"), { toolRoot: repository }), { mergedAt: null, pr: null }, "a key history never held is no date, not a wrong one");
  assert.deepEqual(mergeOf(FLAG("NEW_FLAG", "rows.newThing", "src/f.ts"), { toolRoot: join(repository, "..", "not-a-repository") }), { mergedAt: null, pr: null }, "no history (an installed tool) is no date, and the flag is still counted");
  assert.deepEqual(mergeOf(FLAG("X", "rows.x"), { run: () => { throw new Error("git is not here"); } }), { mergedAt: null, pr: null });
});
