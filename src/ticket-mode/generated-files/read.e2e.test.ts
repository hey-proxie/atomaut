// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- every case is given what it reads, and no GitHub account is what this file tests
/**
 * A11-558 over a real clone: `read.test.ts` answers git from plain data, and only real git shows the declaration is taken from what the clone's default branch holds.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { defaultGit } from "../worktree-ready/worktree.ts";
import { generatedOf, readGenerated } from "./read.ts";

const REPO = "agent-org";
const DECLARED = [{ path: "eslint-suppressions.json", regenerate: "npx eslint --prune-suppressions src" }];

/** A clone, under `root`, of a bare remote whose default branch holds `DECLARED` as `.agent-org/generated.json`. */
function declaringClone(root: string): string {
  const remote = join(root, "remote.git");
  const seed = join(root, "seed");
  fixtureGit(root, "init", "--bare", "-b", "main", remote);
  mkdirSync(join(seed, ".agent-org"), { recursive: true });
  writeFileSync(join(seed, ".agent-org", "generated.json"), JSON.stringify({ generated: DECLARED }));
  fixtureGit(seed, "init", "-b", "main");
  fixtureGit(seed, "add", ".");
  fixtureGit(seed, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-m", "init");
  fixtureGit(seed, "push", remote, "main");
  const clone = join(root, "clone");
  fixtureGit(root, "clone", remote, clone);
  return clone;
}

test("A11-558: a real clone's default branch is where the declaration is read from", async () => {
  const clone = declaringClone(temporaryDirectory("a11-558-"));
  const context = { settings: { clones: { [REPO]: clone } }, git: defaultGit, readMs: 10_000, now: () => 1, recordSaid: new Set<string>() } as unknown as PoolContext;
  await readGenerated(context, [REPO]);
  assert.deepEqual(generatedOf(context, REPO), DECLARED);
});
