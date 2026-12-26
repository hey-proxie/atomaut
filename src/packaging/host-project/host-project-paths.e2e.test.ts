// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/** (#2620) The board-report dispatcher is a shell script: it runs under a stub `gh` first on its PATH, so nothing reaches GitHub. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PLUGIN_HOST_DIR } from "../../host-units/shipped-unit-texts-and-declarations.ts";

const DISPATCH = join(PLUGIN_HOST_DIR, "board-report-dispatch.sh");

function assertDispatchFollowsDeclaration(root: string) {
  mkdirSync(join(root, ".agent-org"));
  writeFileSync(join(root, ".agent-org/project.json"), JSON.stringify({ tracker: [{ repo: "acme/widgets" }], units: { boardReportWorkflow: "daily.yml" } }));
  const other = dispatch(root);
  assert.equal(other.status, 0, other.stderr);
  assert.equal(other.calls[0], "workflow run daily.yml --repo acme/widgets", "a fixture project changes both");
  writeFileSync(join(root, ".agent-org/project.json"), JSON.stringify({ tracker: [{ repo: "acme/widgets" }], units: {} }));
  const refused = dispatch(root);
  assert.notEqual(refused.status, 0, "a declaration that names no workflow FAILS the dispatch");
  assert.deepEqual(refused.calls, [], "and reaches `gh` never: a default would dispatch the wrong project's board");
  assert.match(refused.stderr, /does not declare workflow/);
}

/**
 * Run the dispatcher in `cwd` with a stub `gh` that records its arguments, one call per line.
 * @param cwd the project directory the dispatcher runs in
 */
function dispatch(cwd: string) {
  const bin = mkdtempSync(join(tmpdir(), "dispatch-bin-2620-"));
  const log = join(bin, "calls");
  writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "$*" >> "${log}"\ncase "$1" in run) echo 4242;; esac\n`);
  chmodSync(join(bin, "gh"), 0o755);
  const done = spawnSync("bash", [DISPATCH], { cwd, encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}` } });
  const calls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
  rmSync(bin, { recursive: true, force: true });
  return { status: done.status, calls, stderr: done.stderr };
}

test("#2620: the dispatcher dispatches the workflow the project declares, on the repository it declares", () => {
  const root = mkdtempSync(join(tmpdir(), "dispatch-project-2620-"));
  try {
    assertDispatchFollowsDeclaration(root);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
