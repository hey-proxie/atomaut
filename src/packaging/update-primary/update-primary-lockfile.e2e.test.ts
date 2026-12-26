// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a throwaway git repository in a temporary directory; nothing reaches GitHub
/**
 * `primary:update`'s lockfile question asked through the REAL changed-files helper, over real commits. What the answer makes the command do is `update-primary.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lockfileMoved } from "../../update-primary-program.ts";
import { changedFiles } from "../../lib/changed-files.ts";
import { withGitSandbox } from "../../lib/git/git-sandbox.ts";

test("#1384 lockfileMoved through the REAL changed-files helper: the root lockfile, across one commit or several", () => {
  withGitSandbox((sandbox) => {
    const commitWith = (path: string, content: string) => {
      mkdirSync(join(sandbox.dir, path, ".."), { recursive: true });
      writeFileSync(join(sandbox.dir, path), content);
      sandbox.run(["add", path]);
      sandbox.commit(`write ${path}`);
      return sandbox.run(["rev-parse", "HEAD"]).trim();
    };
    const changed = (range: string[], pathspec: string[]) => changedFiles(range, { repoRoot: sandbox.dir, pathspec });
    const first = commitWith("pnpm-lock.yaml", '{"lockfileVersion":3}\n');
    const readmeOnly = commitWith("README.md", "docs\n");
    const nestedOnly = commitWith("packages/x/pnpm-lock.yaml", "{}\n");
    const lockfile = commitWith("pnpm-lock.yaml", '{"lockfileVersion":3,"packages":{}}\n');
    sandbox.run(["mv", "pnpm-lock.yaml", "moved-lock.json"]);
    sandbox.commit("move the lockfile away");
    const movedAway = sandbox.run(["rev-parse", "HEAD"]).trim();
    assert.equal(lockfileMoved(changed, first, readmeOnly), false, "a README-only move is not a lockfile move");
    assert.equal(lockfileMoved(changed, readmeOnly, nestedOnly), false, "a nested pnpm-lock.yaml is not the root one");
    assert.equal(lockfileMoved(changed, nestedOnly, lockfile), true, "the root lockfile changed");
    assert.equal(lockfileMoved(changed, first, lockfile), true, "a fast-forward spanning several commits, the real shape");
    assert.equal(lockfileMoved(changed, lockfile, movedAway), true,
      "a lockfile moved AWAY is a lockfile move. NOT a pin on #939's --no-renames: measured, this stays true with "
      + "the flag removed from changed-files.ts, because the pathspec excludes the destination. What keeps this "
      + "read on the helper is changed-files-renames.test.ts and the ACCEPTANCE test's no-diff-through-run line");
  });
});
