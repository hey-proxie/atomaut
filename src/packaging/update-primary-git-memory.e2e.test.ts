// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- throwaway git repositories in temporary directories; nothing reaches GitHub
/**
 * THE CONTRACT of `primary:update`'s stand-in git (`update-primary-git-memory.test.support.ts`): one list of cases, run against real git and against the stand-in.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixtureGit } from "../lib/git-fixture.ts";
import { headOf, twoPrimaries } from "./update-primary-repository-fixture.ts";
import { commonDirectoryGit, NEWEST, primaryAtStale, primaryGit, STALE } from "./update-primary-git-memory.test.support.ts";

/** A primary at `root` with its worktree and a folder in no repository, the `git` of each seam, and the two commits of its origin. */
type World = { git: (args: string[]) => string; common: (cwd: string) => string; root: string; worktree: string; outside: string; stale: string; newest: string };

const COMMON = ["rev-parse", "--path-format=absolute", "--git-common-dir"];

function realWorld(): World {
  const { base, control, stale, newest } = twoPrimaries();
  return { git: (args) => fixtureGit(control.primary, ...args), common: (cwd) => fixtureGit(cwd, ...COMMON), root: control.primary, worktree: control.worktree, outside: base, stale, newest };
}

function standInWorld(): World {
  const primary = primaryAtStale();
  const asked = commonDirectoryGit({ primaries: new Map([["/repo", primary]]), worktrees: new Map([["/tree", "/repo"]]) });
  return { git: primaryGit(primary), common: (cwd) => asked(COMMON, cwd), root: "/repo", worktree: "/tree", outside: "/nowhere", stale: STALE, newest: NEWEST };
}

/** What a case saw in its world, and what it must have seen there. */
type Seen = { seen: unknown; expected: unknown };

const at = ({ git }: World, ref: string): string => git(["rev-parse", ref]).trim();

function commonDirectory(world: World): Seen {
  const { common, root, worktree, outside } = world;
  return { seen: [common(worktree).trim(), common(root).trim(), statusOf(() => common(outside))], expected: [`${root}/.git`, `${root}/.git`, 128] };
}

/** The exit status `call` fails with, or 0. */
function statusOf(call: () => unknown): number | undefined {
  try {
    call();
    return 0;
  } catch (error) {
    return (error as { status?: number }).status;
  }
}

function move(world: World): Seen {
  world.git(["fetch", "origin"]);
  const fetched = [at(world, "HEAD"), at(world, "refs/remotes/origin/main")];
  world.git(["checkout", "--detach", "origin/main", "--quiet"]);
  return { seen: [...fetched, at(world, "HEAD"), at(world, "refs/heads/main")], expected: [world.stale, world.newest, world.newest, world.stale] };
}

function localMain(world: World): Seen {
  const { git, stale, newest } = world;
  git(["fetch", "origin"]);
  const ancestor = statusOf(() => git(["merge-base", "--is-ancestor", "refs/heads/main", newest]));
  const wrongOld = statusOf(() => git(["update-ref", "refs/heads/main", newest, newest]));
  git(["update-ref", "refs/heads/main", newest, stale]);
  const behind = statusOf(() => git(["merge-base", "--is-ancestor", "refs/heads/main", stale]));
  return { seen: [ancestor, wrongOld, at(world, "refs/heads/main"), behind], expected: [0, 128, newest, 1] };
}

const CASES: [string, (world: World) => Seen][] = [
  ["a worktree and its primary name the primary's git directory, and a folder in no repository is exit 128", commonDirectory],
  ["a fetch moves origin/main only, and the detach moves HEAD only", move],
  ["local main moves only from the value named, and is an ancestor only of what comes after it", localMain],
];

for (const [name, world] of [["git", realWorld], ["memory", standInWorld]] as const) {
  for (const [title, run] of CASES) {
    test(`${name}: ${title}`, () => {
      const { seen, expected } = run(world());
      assert.deepEqual(seen, expected);
    });
  }
}
test("git: the fixture's primaries start detached at the stale commit", () => {
  const { witness, stale } = twoPrimaries();
  assert.equal(headOf(witness.primary), stale);
});
