/** HEY-612: the script a worker's settings add to `CLAUDE_ENV_FILE`, run as Claude Code runs it, before a command in the command's shell, over a made-up cgroup tree */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { ClosingSettings } from "./closed-input.e2e.types.ts";
import type { GroupRun } from "./commands-group.e2e.types.ts";
import { workerSettings } from "./worker-files.ts";

const SETTINGS = workerSettings({ model: "sonnet", ticketDir: "/d", readDirs: [], hook: { node: "node", bin: "bin" } }) as ClosingSettings;
const SCRIPT = present(SETTINGS.hooks.SessionStart[0].hooks[1].args.at(-1), "the script path of the group hook");
const SCOPE = "/runs.slice/agent-org-run-HEY_612-1.scope";
const HEAP = "--max-old-space-size=5120";
const NAMED_HEAPS = ["--max-old-space-size=8192", "--max_old_space_size=8192", "--no-warnings --max-old-space-size-percentage=50", "--max-heap-size=900"];

for (const shell of ["bash", "zsh"]) allTestsIn(shell);

/** Every test of the script run by `shell`. */
function allTestsIn(shell: string): void {
  const skip = spawnSync(shell, ["-c", "true"], { env: sandboxGitEnvironment() }).status === 0 ? false : `${shell} is not installed here`;
  testsIn(shell, skip);
  bareTestsIn(shell, skip);
}

/** The tests of the script run by `shell`, skipped where `skip` says why. */
function testsIn(shell: string, skip: string | false): void {
  test(`HEY-612: a ${shell} command's shell moves itself into its run's \`commands\` group and takes the heap setting`, { skip }, () => {
    for (const cgroup of [`${SCOPE}/agent`, SCOPE, `${SCOPE}/commands`]) {
      assert.deepEqual(ran({ cgroup, shell }), { status: 0, stderr: "", options: HEAP, leftOver: "unset", moved: true }, cgroup);
    }
  });

  test(`HEY-612: a ${shell} shell that refuses to overwrite a file with \`>\` moves all the same`, { skip }, () => {
    assert.equal(ran({ shell, isNoClobber: true }).moved, true);
  });

  test(`HEY-612: a ${shell} command still runs, unchanged, when its shell cannot move`, { skip }, () => {
    const asBefore = { status: 0, stderr: "", options: "", leftOver: "unset" };
    assert.deepEqual(ran({ hasGroups: false, shell }), { ...asBefore, moved: null }, "a scope with no groups");
    assert.deepEqual(ran({ cgroup: "/app.slice/session-3.scope", shell }), { ...asBefore, moved: null }, "no run's scope");
  });

  test(`HEY-612: what NODE_OPTIONS holds in ${shell} is kept, and a heap size the caller named is the only one`, { skip }, () => {
    assert.equal(ran({ nodeOptions: "--no-warnings", shell }).options, `--no-warnings ${HEAP}`);
    assert.deepEqual(NAMED_HEAPS.map((nodeOptions) => ran({ nodeOptions, shell }).options), NAMED_HEAPS);
  });
}

const BARE = "/runs.slice/agent-org-run-HEY_612-bare-1.scope";

/** The test of the script's move into a bare scope, run by `shell`, skipped where `skip` says why. */
function bareTestsIn(shell: string, skip: string | false): void {
  test(`HEY-676: a ${shell} command's shell moves itself into its run's bare scope, from the agent's group, the scope and the bare scope itself`, { skip }, () => {
    for (const cgroup of [`${SCOPE}/agent`, SCOPE, `${SCOPE}/commands`, BARE]) {
      assert.deepEqual(ran({ cgroup, shell, hasBare: true }), { status: 0, stderr: "", options: HEAP, leftOver: "unset", moved: null, movedBare: true }, cgroup);
    }
  });
}

/** What a command sees after the script, run by `shell` with `nodeOptions` in a shell whose cgroup file says `cgroup`, over a tree where that cgroup's scope has a `commands` group when `hasGroups`; `isNoClobber` sets `noclobber` first; `hasBare` gives it a bare scope too. */
function ran({ cgroup = `${SCOPE}/agent`, hasGroups = true, nodeOptions = "", shell = "bash", isNoClobber = false, hasBare = false }: GroupRun = {}) {
  const directory = temporaryDirectory("commands-group-");
  const group = join(directory, "root", cgroup === BARE ? SCOPE : cgroup.replace(/\/(?:agent|commands)$/, ""), "commands");
  const bare = join(directory, "root", BARE);
  if (hasBare) mkdirSync(bare, { recursive: true });
  if (hasGroups) mkdirSync(group, { recursive: true });
  writeFileSync(join(directory, "cgroup"), `0::${cgroup}\n`);
  if (isNoClobber) writeFileSync(join(group, "cgroup.procs"), "");
  const environment = { ...sandboxGitEnvironment(), ATOMAUT_CGROUP_ROOT: join(directory, "root"), ATOMAUT_CGROUP_OF_SHELL: join(directory, "cgroup"), NODE_OPTIONS: nodeOptions };
  const command = String.raw`printf '%s\n%s\n%s' "$$" "$NODE_OPTIONS" "${"$"}{atomaut_scope-unset}"`;
  const run = `${isNoClobber ? "set -o noclobber; " : ""}. "$1"; eval "$2"`;
  const { status, stdout, stderr } = spawnSync(shell, ["-c", run, shell, SCRIPT, command], { env: environment, encoding: "utf8" });
  const [pid, options, leftOver] = stdout.split("\n", 3);
  const movedInto = (at: string): boolean | null => (existsSync(join(at, "cgroup.procs")) ? readFileSync(join(at, "cgroup.procs"), "utf8").trim() === pid : null);
  return { status, stderr, options, leftOver, moved: movedInto(group), ...(hasBare && { movedBare: movedInto(bare) }) };
}
