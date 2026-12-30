/**
 * A11-540: `scripts/changeset-sweep-gone.ts`, the one command a changeset-sweep pull request's acceptance runs. It must be able to FAIL: a listed file that still exists, an empty list, a path outside `.changeset/`
 * and the folder's README each fail it, and only a list of deleted changesets passes. (`scripts/` is not collected by the runner, so its test sits here.)
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { main, sweepProblems, sweptPaths } from "../../../scripts/changeset-sweep-gone/changeset-sweep-gone-program.ts";
import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";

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


const SCRIPT = new URL("../../../scripts/changeset-sweep-gone.ts", import.meta.url);
const roots: string[] = [];
after(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });

test("run as a command from a repository root it exits 1 for a file that is still there and 0 once it is gone, and 1 without a readable `--file`", async () => {
  const root = mkdtempSync(join(tmpdir(), "changeset-sweep-gone-"));
  roots.push(root);
  mkdirSync(join(root, ".changeset"));
  writeFileSync(join(root, ".changeset", "a.md"), "---\n---\n");
  writeFileSync(join(root, "acceptance.md"), acceptance("- `.changeset/a.md`"));
  const run = (...arguments_: string[]) => inProcess(asProgram(SCRIPT, arguments_, main), {}, root);
  const still = await run("--file=acceptance.md");
  assert.equal(still.status, 1);
  assert.match(still.stdout, /'\.changeset\/a\.md' still exists/);
  rmSync(join(root, ".changeset", "a.md"));
  const gone = await run("--file=acceptance.md");
  assert.equal(gone.status, 0);
  assert.match(gone.stdout, /all 1 swept changesets are gone/);
  const noFile = await run();
  assert.equal(noFile.status, 1);
  const missing = await run("--file=missing.md");
  assert.equal(missing.status, 1);
});
