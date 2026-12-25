// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a throwaway git repository in a temporary directory; nothing reaches GitHub
/**
 * THE CONTRACT of the row walk's stand-in git (`row-git-memory.test.support.ts`): one list of cases, run against real git and against the stand-in.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { branchTouching, commitFileIn, syntheticRepo } from "./row-reachability-fixture.ts";
import { branchWith, commitTo, memoryRows } from "./row-git-memory.test.support.ts";

/** A repository with `origin/main` and two branches: `held` changes the guide; `landed` changes `elsewhere.mjs`, which `main` then writes the same way. */
type Run = (args: string[]) => string;

/** The cases only read, so each world is made by `build` once. */
function once(build: () => Run): () => Run {
  let built: Run | undefined;
  return () => (built ??= build());
}

const cleanups: (() => void)[] = [];
after(() => cleanups.forEach((cleanup) => cleanup()));

function realWorld(): Run {
  const { repo, run, cleanup } = syntheticRepo();
  cleanups.push(cleanup);
  branchTouching({ run, repo, name: "held", path: "docs/guide.md" });
  branchTouching({ run, repo, name: "landed", path: "elsewhere.mjs" });
  commitFileIn({ repo, run }, { file: "elsewhere.mjs", text: "changed\n", message: "the same change lands" });
  run(["update-ref", "refs/remotes/origin/main", "HEAD"]);
  return run;
}

function standInWorld(): Run {
  const rows = memoryRows();
  branchWith(rows, "held", { path: "docs/guide.md" });
  branchWith(rows, "landed", { path: "elsewhere.mjs" });
  commitTo(rows, "elsewhere.mjs", "changed\n");
  rows.publish();
  return rows.run;
}

/** `0` and what `run` printed for `args`, or the exit status it failed with. */
function outcome(run: Run, args: string): [number | undefined, string] {
  try {
    return [0, run(args.split(" ")).trim()];
  } catch (error) {
    return [(error as { status?: number }).status, ""];
  }
}

const CASES: [string, [string, number, string?][]][] = [
  ["origin/main is readable", [["rev-parse --verify --quiet origin/nothing^{commit}", 1]]],
  ["cat-file finds a file and a folder, and is 128 for a missing path or revision", [
    ["cat-file -e origin/main:docs/guide.md", 0], ["cat-file -e origin/main:docs/", 0], ["cat-file -e origin/main:nothing.mjs", 128], ["cat-file -e origin/nothing:docs/", 128]]],
  ["grep is 0 for a match anywhere in the tree, 1 for none and 128 for a revision that cannot be read", [
    ["grep -q -F -e one origin/main", 0], ["grep -q -F -e o.e origin/main", 1], ["grep -q -F -e nowhere held", 1], ["grep -q -F -e const origin/nothing", 128]]],
  ["a diff since the merge base and a diff of the two tips say what each branch still holds", [
    ["diff --numstat origin/main...held -- docs/", 0, "1\t1\tdocs/guide.md"], ["diff --numstat origin/main held -- docs/guide.md", 0, "1\t1\tdocs/guide.md"],
    ["diff --numstat origin/main...landed -- elsewhere.mjs", 0, "1\t1\telsewhere.mjs"], ["diff --numstat origin/main landed -- elsewhere.mjs", 0, ""]]],
];

for (const [name, world] of [["git", once(realWorld)], ["memory", once(standInWorld)]] as const) {
  for (const [title, calls] of CASES) {
    test(`${name}: ${title}`, () => {
      const run = world();
      assert.deepEqual(calls.map(([args]) => outcome(run, args)), calls.map(([, status, printed = ""]) => [status, printed]));
      assert.match(outcome(run, "rev-parse --verify --quiet origin/main^{commit}")[1], /^[0-9a-f]{40}$/);
    });
  }
}
