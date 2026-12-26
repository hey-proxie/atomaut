// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git runs in disposable repositories under a temporary folder, and pnpm is replaced; nothing reaches the network or `gh`.
/**
 * The dependency install of `update-tool.ts` (a11ign/agent-org#714) on real git, whole: the fresh worktree beside the checkout, the swap and the clean-up. `update-tool.test.ts` holds each decision on the stand-in.
 * FIRST: the import of `host-units-project.ts` below makes the tool a project, which `update-tool.ts` resolves at import.
 */
import "../packaging/host-units-project.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { copiedRepository } from "../lib/test-runs/copied-repository-fixture.ts";
import { installDependencies, updateTool } from "../update-tool-program.ts";
import { realWorld } from "../install/update/release-world-real.ts";
import type { InstallHost, HostBody, TreeInstall } from "./dependency-install.e2e.types.ts";

const packageAt = (version: string): string => JSON.stringify({ name: "tool", version: "1.0.0", dependencies: { dep: `^${version}` } });
const installedIn = (root: string): string => JSON.parse(readFileSync(join(root, "node_modules", "dep", "package.json"), "utf8")).version;
const install = (root: string, version: string): void => { put(join(root, "node_modules", "dep", "package.json"), JSON.stringify({ name: "dep", version })); };

/** Write `text` to `file`, its folder made first. */
function put(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** Hands each test a copy of one host, whose paths are its own. */
const hostTool = copiedRepository("update-tool-install-", toolBelow);

/** Run `body` on a host of its own. */
function withHost(body: HostBody): void {
  const tool = hostTool();
  body({ tool, git: realWorld().gitIn(tool) });
}

/** A checkout at v1.0.0 holding its dependency, below `scratch`, whose origin has cut v1.0.1 with a newer one. */
function toolBelow(scratch: string): string {
  const [upstream, tool] = [join(scratch, "upstream"), join(scratch, "tool")];
  mkdirSync(upstream);
  realWorld().init(upstream);
  put(join(upstream, ".gitignore"), "node_modules\n");
  cut(upstream, "v1.0.0", "1.0.0");
  realWorld().clone(upstream, tool);
  install(tool, "1.0.0");
  cut(upstream, "v1.0.1", "2.0.0");
  return tool;
}

/** Cut the release `tag` of the repository `upstream`, which declares `dep` at `version`. */
function cut(upstream: string, tag: string, version: string): void {
  put(join(upstream, "package.json"), packageAt(version));
  realWorld().commit(upstream, tag);
  realWorld().tag(upstream, tag);
}

/** Move `host` to the newest release, `pnpm` being what the install does in the fresh tree it is given. */
const move = (host: InstallHost, pnpm: TreeInstall): string => updateTool(host.tool, {
  run: host.git, toolVersion: "latest", lostByMove: () => [],
  installDeps: (tag) => installDependencies({ root: host.tool, tag, run: host.git, exec: (_file: string, _arguments: string[], options: any) => { pnpm(options.cwd); }, pnpm: (commandArguments) => ({ command: "pnpm", args: commandArguments }) }),
});

const headTag = ({ git }: InstallHost): string => git(["describe", "--tags", "--exact-match", "HEAD"]).trim();
const worktrees = ({ git }: InstallHost): string[] => git(["worktree", "list", "--porcelain"]).split("\n").filter((line) => line.startsWith("worktree "));

test("on real git, a release with a newer dependency is installed in a worktree beside the checkout, swapped in, and nothing is left behind", () => {
  withHost((host) => {
    const trees: string[] = [];
    move(host, (tree) => {
      trees.push(tree);
      assert.equal(realWorld().gitIn(tree)(["rev-parse", "HEAD"]), host.git(["rev-parse", "refs/tags/v1.0.1^{commit}"]), "the fresh tree is at the release");
      install(tree, "2.0.0");
    });
    assert.deepEqual([trees.length, headTag(host), installedIn(host.tool)], [1, "v1.0.1", "2.0.0"]);
    assert.deepEqual(worktrees(host), [`worktree ${host.tool}`]);
    assert.deepEqual([trees[0]!, join(host.tool, "node_modules.superseded")].filter(existsSync), []);
  });
});

test("on real git, an install that fails leaves the checkout, its dependencies and the list of worktrees as they were", () => {
  withHost((host) => {
    const said = move(host, () => { throw Object.assign(new Error("Command failed: pnpm install"), { stderr: "ENOTFOUND" }); });
    assert.match(said, /HELD at .* NOT moved to v1\.0\.1/);
    assert.deepEqual([headTag(host), installedIn(host.tool), worktrees(host)], ["v1.0.0", "1.0.0", [`worktree ${host.tool}`]]);
  });
});
