/** HEY-35: the node the installs link, started: that it strips types is asked of the program itself. `host-units-project.ts` is the first of the tool imports (#3233). */
import "../../packaging/host-units-project.ts";

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readlinkSync } from "node:fs";
import { test } from "node:test";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { hostInstallUnattended, hostUnitsInstallWithNode, upkeepSteps } from "./unit-install-passes.ts";
import { bareHost, janitorsNode } from "./unit-node.test.support.ts";

const typeSupportOf = (node: string): string => execFileSync(node, ["-p", "process.features.typescript"], { encoding: "utf8", env: sandboxGitEnvironment() }).trim();

test("HEY-35: a person's install leaves a node, which strips types, where the janitor's ExecStart looks for one", () => {
  const staged = bareHost();
  assert.equal(existsSync(staged.node), false, "POSITIVE CONTROL: this host has none");
  hostUnitsInstallWithNode(staged.deps);
  const started = janitorsNode(staged.home, staged.deps.installedDir);
  assert.equal(started, staged.node, "the unit names the path this is about");
  assert.equal(readlinkSync(staged.node), process.execPath, "the node the install runs under");
  assert.match(typeSupportOf(started), /^(strip|transform)$/);
  assert.ok(staged.said.some((line) => line.includes(`installed ${staged.node} -> ${process.execPath}`)), staged.said.join(""));
});

test("HEY-35: the install an update runs does the same, before it writes and starts the units", () => {
  const staged = bareHost();
  const steps = upkeepSteps(staged.deps).filter(({ name }) => name.startsWith("the units"));
  assert.deepEqual(steps.map(({ name }) => name), ["the units' node", "the units"]);
  assert.deepEqual(hostInstallUnattended({ steps }), []);
  assert.match(typeSupportOf(janitorsNode(staged.home, staged.deps.installedDir)), /^(strip|transform)$/);
});
