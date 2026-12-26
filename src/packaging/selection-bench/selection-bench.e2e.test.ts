// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a throwaway git repository in a temporary directory; nothing reaches `gh`
/** `selection-bench.ts` over a real repository: a ref is selected for in a scratch clone, and the checkout it came from is left as it was (HEY-54). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { describeRefs, measureRefs } from "../../../scripts/selection-bench-program.ts";
import { BENCH_FILES } from "./selection-bench.test.support.ts";

/**
 * The branch `name` off `main` in `at`, holding `files`, with `main` checked out again.
 * @param at the repository
 * @param name the branch
 * @param files what it writes, path to text
 */
function branchHolding(at: ReturnType<typeof repository>, name: string, files: Record<string, string>): void {
  const { git, write } = at;
  git("checkout", "--quiet", "-b", name, "main");
  for (const [path, text] of Object.entries(files)) write(path, text);
  git("add", "-A");
  git("commit", "--quiet", "-m", name);
  git("checkout", "--quiet", "main");
}

function repository() {
  const root = temporaryDirectory("selection-bench-tree-");
  const git = (...commandArguments: string[]): string => fixtureGit(root, ...commandArguments).trim();
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  for (const [path, text] of Object.entries(BENCH_FILES)) write(path, text);
  git("init", "--quiet", "--initial-branch=main");
  git("add", "-A");
  git("commit", "--quiet", "-m", "base");
  return { root, git, write };
}

test("a ref is selected for over its own tree, a fallback counts as the whole suite, and the checkout is left as it was", () => {
  const at = repository();
  branchHolding(at, "adds", {
    "src/added.test.ts": 'import { mid } from "./mid.ts";\nmid;\n',
    "src/mid.ts": 'import { leaf } from "./leaf.ts";\nexport const mid = leaf + 1;\n',
  });
  branchHolding(at, "manifest", { "package.json": "{}\n" });

  const selections = measureRefs(at.root, ["adds", "manifest"], { base: "main" });

  assert.deepEqual(selections.map(({ ref, selected, suite }) => ({ ref, selected, suite })), [{ ref: "adds", selected: 2, suite: 5 }, { ref: "manifest", selected: 4, suite: 4 }]);
  assert.equal(selections[0].line, "tests: 2 of 5: the tests that import or name a changed file (2)");
  assert.equal(describeRefs(selections).at(-1), "median share over 2 refs: 40.0%");
  assert.equal(at.git("branch", "--show-current"), "main");
  assert.equal(at.git("status", "--porcelain"), "");
});
