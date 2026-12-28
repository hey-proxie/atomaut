import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { main } from "../../worktree/worktree-owner-program.ts";
import { presentScopes } from "../../worktree/worktree-scopes.ts";

const scratch: string[] = [];
afterEach(() => {
  for (const base of scratch.splice(0)) rmSync(base, { recursive: true, force: true });
});

/**
 * HEY-212: plain directories with real symlinks, as a11ign's own failing test builds them. `base/primary/packages/agent-org` and an empty tree `base/wt`.
 *
 * @returns the paths; `afterEach` removes the base
 */
function consumerTrees() {
  const created = mkdtempSync(join(tmpdir(), "owner-scope-"));
  const base = realpathSync(created);
  scratch.push(base);
  const primary = join(base, "primary", "packages", "agent-org");
  const tree = join(base, "wt");
  mkdirSync(primary, { recursive: true });
  mkdirSync(tree);
  return { base, tree, primary, checkout: join(base, "primary") };
}

test("HEY-212 presentScopes: every @ dir without a root scope, .pnpm skipped, @hey-proxie when none", () => {
  const { tree } = consumerTrees();
  assert.deepEqual(presentScopes(tree), ["@hey-proxie"]);
  for (const directory of [".pnpm", ".bin", "left-pad", "@b", "@a"]) mkdirSync(join(tree, "node_modules", directory), { recursive: true });
  assert.deepEqual(presentScopes(tree), ["@a", "@b"]);
});

test("HEY-212 presentScopes: the root scope wins; unparsable and unscoped package.json count as none", () => {
  const { tree } = consumerTrees();
  mkdirSync(join(tree, "node_modules", "@a"), { recursive: true });
  writeFileSync(join(tree, "package.json"), "{ not json");
  assert.deepEqual(presentScopes(tree), ["@a"]);
  writeFileSync(join(tree, "package.json"), JSON.stringify({ name: "unscoped" }));
  assert.deepEqual(presentScopes(tree), ["@a"]);
  writeFileSync(join(tree, "package.json"), JSON.stringify({ name: "@root/pkg" }));
  assert.deepEqual(presentScopes(tree), ["@root"]);
});


/**
 * Link `<tree>/node_modules/<package>` to `target`.
 *
 * @param tree the worktree
 * @param packageName a scoped name such as `@acme/x`
 * @param target what the link points at
 */
function link(tree: string, packageName: string, target: string) {
  const at = join(tree, "node_modules", packageName);
  mkdirSync(join(at, ".."), { recursive: true });
  symlinkSync(target, at);
}

/**
 * The CLI, run the way a session runs it.
 *
 * @param tree the worktree asked about
 * @returns its exit status, output and resolution lines
 */
async function whose(tree: string) {
  const command = asProgram(new URL("../../worktree/worktree-owner.ts", import.meta.url), [tree], () => main());
  const result = await inProcess(command, { ...sandboxGitEnvironment(), A11Y_SESSION: "worker-capture" });
  return { status: result.status, out: result.stdout, err: result.stderr, lines: result.stdout.split("\n").filter((line) => line.includes("resolve")) };
}

test("HEY-212 THE CALLER: a consumer's own scope that resolves OUTSIDE is classified, with no root package.json", async () => {
  const { tree, primary, checkout } = consumerTrees();
  link(tree, "@a11ign/agent-org", primary);
  const asked = await whose(tree);
  assert.equal(asked.status, 0, asked.err);
  assert.match(asked.out, /UNSTAMPED/);
  assert.ok(asked.out.includes(`@a11ign/* resolve OUTSIDE this worktree, to ${checkout}`), asked.out);
  assert.doesNotMatch(asked.out, /no @hey-proxie/);
});

test("HEY-212: a root package.json's scope is the only one classified", async () => {
  const { base, tree } = consumerTrees();
  writeFileSync(join(tree, "package.json"), JSON.stringify({ name: "@acme/root" }));
  mkdirSync(join(base, "outside", "x"), { recursive: true });
  link(tree, "@acme/x", join(base, "outside", "x"));
  link(tree, "@other/y", join(base, "outside", "x"));
  const { lines } = await whose(tree);
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(lines[0], /@acme\/\* resolve OUTSIDE/);
  assert.doesNotMatch(lines[0], /@other/);
});

test("HEY-212: a tree showing no scope still prints the @hey-proxie line", async () => {
  const { tree } = consumerTrees();
  const { out } = await whose(tree);
  assert.match(out, /no @hey-proxie\/\* resolve here/);
});

test("HEY-212: registry installs of third-party scopes are summed up in one line, never told to delete node_modules", async () => {
  const { tree, primary } = consumerTrees();
  const stored = join(tree, "node_modules", ".pnpm", "@types+node@1", "node_modules", "@types", "node");
  mkdirSync(stored, { recursive: true });
  link(tree, "@types/node", stored);
  link(tree, "@a11ign/agent-org", primary);
  const { out } = await whose(tree);
  assert.match(out, /@a11ign\/\* resolve OUTSIDE/);
  assert.match(out, /1 other scope\(s\) \(@types\) resolve to registry installs under node_modules\/\.pnpm\//);
  assert.doesNotMatch(out, /@types\/\* resolve to a COPY/);
});

test("HEY-212: a frozen copy of a third-party scope that is NOT in the pnpm store still gets the full stale-copy line", async () => {
  const { tree } = consumerTrees();
  mkdirSync(join(tree, "node_modules", "@acme", "x"), { recursive: true });
  const { out } = await whose(tree);
  assert.match(out, /@acme\/\* resolve to a COPY/);
});

test("HEY-212: an advisory command never throws on odd trees: node_modules a file, an @scope a file, package.json a directory", async () => {
  const { tree } = consumerTrees();
  writeFileSync(join(tree, "node_modules"), "not a directory");
  const bare = await whose(tree);
  assert.equal(bare.status, 0, bare.err);
  rmSync(join(tree, "node_modules"));
  mkdirSync(join(tree, "node_modules"));
  writeFileSync(join(tree, "node_modules", "@types"), "not a directory");
  mkdirSync(join(tree, "node_modules", "@ok"));
  const scoped = await whose(tree);
  assert.equal(scoped.status, 0, scoped.err);
  assert.match(scoped.out, /@ok\/\* resolve here/);
  mkdirSync(join(tree, "package.json"));
  const withDirectory = await whose(tree);
  assert.equal(withDirectory.status, 0, "an unreadable package.json is no root scope");
});
