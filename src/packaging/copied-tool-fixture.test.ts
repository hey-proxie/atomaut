/**
 * no-token: none -- copies files into a temporary directory; nothing here reaches `gh`, `herdr` or `git`
 *
 * HEY-96: a copy of the tool never reads the run's state directory, and is never left to the machine's `HOME`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { temporaryDirectory } from "../lib/tmp-fixture.ts";
import { copyToolAndProject, installedRuntimeOverrides, toolFile } from "./copied-tool-fixture.ts";

const stateDirOf = (hostFile: string | undefined): unknown => (JSON.parse(readFileSync(hostFile ?? "", "utf8")) as { stateDir?: unknown }).stateDir;

test("HEY-96: a copy's host declares no `stateDir`, and the copy is the `HOME` it is run with unless its caller names another", () => {
  assert.ok(stateDirOf(process.env.ATOMAUT_HOST), "POSITIVE CONTROL: the run's host, which the copy's is made from, declares one");
  const root = temporaryDirectory("copied-tool-state-");
  const entry = toolFile("src/lib/git-env.ts");
  const { env } = copyToolAndProject(entry, [entry], root);
  assert.equal(stateDirOf(env.ATOMAUT_HOST), undefined);
  assert.equal(env.HOME, root);
});

test("HEY-112: an offline install of the tool is given every runtime dependency the tool declares", () => {
  const declared = Object.keys((JSON.parse(readFileSync(toolFile("package.json"), "utf8")) as { dependencies: Record<string, string> }).dependencies).sort();
  assert.ok(declared.includes("yaml"), "POSITIVE CONTROL: `yaml`, the dependency the workflow-startups sweep added, is one of them");
  assert.deepEqual(Object.keys(installedRuntimeOverrides()).map((name) => name.replace("atomaut>", "")).sort(), declared);
});
