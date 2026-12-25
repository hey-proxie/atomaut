/**
 * A11-540: `scripts/changeset-sweep-gone.ts`, the one command a changeset-sweep pull request's acceptance runs. It must be able to FAIL: a listed file that still exists, an empty list, a path outside `.changeset/`
 * and the folder's README each fail it, and only a list of deleted changesets passes. (`scripts/` is not collected by the runner, so its test sits here.)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { sweepProblems, sweptPaths } from "../../scripts/changeset-sweep-gone.ts";

const acceptance = (swept: string) => `## What\n\nDeletes changesets.\n\n## Swept\n\n${swept}\n\n## Acceptance\n\n\`\`\`bash\nnode scripts/changeset-sweep-gone.ts --file=x\n\`\`\`\n`;

test("the swept list is the `- <path>` items under `## Swept`, up to the next heading, with or without backticks", () => {
  assert.deepEqual(sweptPaths(acceptance("- `.changeset/a.md`\n- .changeset/b.md")), [".changeset/a.md", ".changeset/b.md"]);
  assert.deepEqual(sweptPaths("## What\n\nnothing\n"), [], "no `## Swept` section is an empty list");
  assert.deepEqual(sweptPaths(acceptance("- `.changeset/a.md`\nprose in the list")), [".changeset/a.md", "prose in the list"], "a line that is not an item is kept, so the check refuses it");
});

test("a listed changeset that still exists FAILS the check, naming it", () => {
  assert.deepEqual(sweepProblems([".changeset/a.md", ".changeset/b.md"], (path) => path === ".changeset/b.md"), ["'.changeset/b.md' still exists"]);
});

test("an empty list FAILS the check: it proves nothing", () => {
  assert.match(sweepProblems([], () => false).join("\n"), /lists no path/);
});

test("a path outside `.changeset/*.md`, a nested one, `config.json` and the folder's README each FAIL the check, even though they do not exist", () => {
  for (const path of ["package.json", ".changeset/config.json", ".changeset/sub/a.md", ".changeset/README.md", ".acceptance/a.md", "../.changeset/a.md", ""]) {
    assert.deepEqual(sweepProblems([path], () => false), [`'${path}' is not a changeset (.changeset/<name>.md): a sweep deletes nothing else`], path);
  }
});

test("a list of changesets that are all gone passes", () => {
  assert.deepEqual(sweepProblems([".changeset/a.md", ".changeset/b.md"], () => false), []);
});
