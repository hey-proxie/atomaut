/**
 * A11-540: `scripts/changeset-sweep-gone.ts`, the one command a changeset-sweep pull request's acceptance runs. It must be able to FAIL: a listed file that still exists, an empty list, a path outside `.changeset/`
 * and the folder's README each fail it, and only a list of deleted changesets passes. (`scripts/` is not collected by the runner, so its test sits here.)
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = resolve(fileURLToPath(import.meta.url), "..", "..", "..", "scripts", "changeset-sweep-gone.ts");
const roots: string[] = [];
after(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });

const acceptance = (swept: string) => `## What\n\nDeletes changesets.\n\n## Swept\n\n${swept}\n\n## Acceptance\n\n\`\`\`bash\nnode scripts/changeset-sweep-gone.ts --file=x\n\`\`\`\n`;

test("run as a command from a repository root it exits 1 for a file that is still there and 0 once it is gone, and 1 without a readable `--file`", () => {
  const root = mkdtempSync(join(tmpdir(), "changeset-sweep-gone-"));
  roots.push(root);
  mkdirSync(join(root, ".changeset"));
  writeFileSync(join(root, ".changeset", "a.md"), "---\n---\n");
  writeFileSync(join(root, "acceptance.md"), acceptance("- `.changeset/a.md`"));
  const run = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: root, encoding: "utf8" });
  const still = run("--file=acceptance.md");
  assert.equal(still.status, 1);
  assert.match(still.stdout, /'\.changeset\/a\.md' still exists/);
  rmSync(join(root, ".changeset", "a.md"));
  const gone = run("--file=acceptance.md");
  assert.equal(gone.status, 0);
  assert.match(gone.stdout, /all 1 swept changesets are gone/);
  assert.equal(run().status, 1);
  assert.equal(run("--file=missing.md").status, 1);
});
