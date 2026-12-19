// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- fixture trees in memory, and a read of this repository's own files; no network
/** HEY-208: a root pnpm-workspace.yaml that lists only the root is settings, and a workspace of one non-root package still fails the layout check. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { checkLayoutTree } from "@hey-proxie/toolchain/layout-check";
import { checkLayout, isSettingsOnlyWorkspace, main } from "./layout-check.ts";

const manifest = (name: string, extra: Record<string, unknown> = {}): string => JSON.stringify({ name, version: "1.0.0", ...extra });
const tree = (workspace: string | null, members: Record<string, string> = {}): Record<string, string> => ({
  "package.json": manifest("agent-org"),
  "README.md": "",
  ...(workspace === null ? {} : { "pnpm-workspace.yaml": workspace }),
  ...members,
});
const SETTINGS = "minimumReleaseAgeExclude:\n  - '@hey-proxie/*'\n";

test("a workspace file that lists only the root passes, in block, flow, quoted and ./ forms", () => {
  for (const packages of ["packages:\n  - '.'\n", "packages: ['.']\n", 'packages:\n  - "."\n', "packages:\n  - ./\n"]) {
    assert.equal(passesAsSettings(tree(`${packages}${SETTINGS}`)), true, packages);
  }
});

/** Whether `files` count as settings only and pass the layout check. */
const passesAsSettings = (files: Record<string, string>): boolean => isSettingsOnlyWorkspace(files) && checkLayout(files).ok;

test("the toolchain's own check fails that same file, so the wrapper is what makes it pass", () => {
  const files = tree(`packages:\n  - '.'\n${SETTINGS}`);
  assert.match(checkLayoutTree(files).message, /workspace-of-one/);
  assert.equal(checkLayout(files).ok, true);
});

test("a workspace of one non-root package still fails workspace-of-one", () => {
  const files = tree(`packages:\n  - 'plugins/a'\n${SETTINGS}`, { "plugins/a/package.json": manifest("a") });
  assert.equal(isSettingsOnlyWorkspace(files), false);
  const result = checkLayout(files);
  assert.equal(result.ok, false);
  assert.match(result.message, /workspace-of-one/);
});

test("a workspace that lists the root beside another package is not settings only, and one of two published packages passes as the toolchain says", () => {
  const files = tree("packages:\n  - '.'\n  - 'plugins/a'\n", { "plugins/a/package.json": manifest("a") });
  assert.equal(isSettingsOnlyWorkspace(files), false);
  assert.deepEqual(checkLayout(files), checkLayoutTree(files));
});

test("a file with no packages list is not settings only, and the toolchain still refuses it", () => {
  assert.throws(() => checkLayout(tree(SETTINGS)), /no top-level `packages:` list/);
});

test("a tree with no workspace file is left to the toolchain", () => {
  assert.equal(isSettingsOnlyWorkspace(tree(null)), false);
  assert.deepEqual(checkLayout(tree(null)), checkLayoutTree(tree(null)));
});

test("this repository passes, and an unreadable folder exits 2", () => {
  const said: string[] = [];
  assert.equal(main(fileURLToPath(new URL("../", import.meta.url)), (line) => said.push(line)), 0, said.join("\n"));
  assert.equal(main("/nonexistent-hey-208-folder", (line) => said.push(line)), 2);
});
