/**
 * no-token: none -- copies files into a temporary directory; nothing here reaches `gh`, `herdr` or `git`
 *
 * HEY-96: a copy of the tool never reads the run's state directory, and is never left to the machine's `HOME`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { copyToolAndProject, installedRuntimeOverrides, toolFile } from "./copied-tool-fixture.ts";
import type { DependencyManifest, StateDirectoryHost } from "./copied-tool-fixture.types.ts";

const stateDirectoryOf = (hostFile = ""): unknown => (JSON.parse(readFileSync(hostFile, "utf8")) as StateDirectoryHost).stateDir;

test("HEY-96: a copy's host declares no `stateDir`, and the copy is the `HOME` it is run with unless its caller names another", () => {
  assert.ok(stateDirectoryOf(process.env.ATOMAUT_HOST), "POSITIVE CONTROL: the run's host, which the copy's is made from, declares one");
  const root = temporaryDirectory("copied-tool-state-");
  const entry = toolFile("src/lib/git-environment.ts");
  const { env } = copyToolAndProject(entry, [entry], root);
  assert.equal(stateDirectoryOf(env.ATOMAUT_HOST), undefined);
  assert.equal(env.HOME, root);
});

test("HEY-112: an offline install of the tool is given every runtime dependency the tool declares", () => {
  const manifest = JSON.parse(readFileSync(toolFile("package.json"), "utf8")) as DependencyManifest;
  const declared = Object.keys(manifest.dependencies).toSorted(compareCodeUnits);
  assert.ok(declared.includes("yaml"), "POSITIVE CONTROL: `yaml`, the dependency the workflow-startups sweep added, is one of them");
  assert.deepEqual(Object.keys(installedRuntimeOverrides()).map((name) => name.replace("atomaut>", "")).toSorted(compareCodeUnits), declared);
});
