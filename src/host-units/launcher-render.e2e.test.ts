// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the launcher is rendered from the shipped template into text; nothing is installed, and the only files are in a temporary home
/**
 * AN ORG HOST'S `agent-org` LAUNCHER RUNS THE INSTALLED TOOL (A11-285).
 *
 * host.json's `tool` is a checkout that `update-tool` moves, while every unit runs `<agent-org home>/tool/current`. A launcher rendered with the checkout was a second version of the tool on every
 * agent's PATH, and the doctor's `atomaut command` row would fail on that host for good. So `@@tool@@` renders as `current` when this machine has one, and as host.json's `tool` when it has not.
 *
 * The import of `../packaging/host-units-project.ts` stays first: it makes a fixture project that `host-units.ts` resolves at import.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import "../packaging/host-units-project.ts";
import { installTool, renderedIn } from "./launcher-render.test.support.ts";

/**
 * Runs the launcher under `sh` with a stand-in `node` first on PATH, which prints its first argument and the two variables, `unset` when one is not set.
 * @param text the launcher's text
 * @param environment the whole environment but PATH
 * @returns the lines the stand-in printed
 */
function runLauncher(text: string, environment: Record<string, string>): string[] {
  const directory = temporaryDirectory("launcher-run-");
  mkdirSync(join(directory, "bin"));
  writeFileSync(join(directory, "bin", "node"), '#!/bin/sh\nprintf \'%s\\n\' "$1" "${ATOMAUT_HOME-unset}" "${ATOMAUT_HOST-unset}"\n');
  chmodSync(join(directory, "bin", "node"), 0o755);
  writeFileSync(join(directory, "launcher"), text);
  const run = spawnSync("/bin/sh", [join(directory, "launcher")], { cwd: directory, encoding: "utf8", env: { PATH: `${join(directory, "bin")}:/usr/bin:/bin`, ...environment } });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trimEnd().split("\n");
}

test("a shell with neither variable set starts the tool in the launcher's home and host file", () => {
  const home = join(temporaryDirectory("launcher-render-"), "custom-home");
  const current = installTool(home);
  writeFileSync(join(home, "host.json"), "{}");
  assert.deepEqual(runLauncher(renderedIn(home), {}), [`${current}/src/bin.ts`, home, join(home, "host.json")]);
});

test("a home or host file the shell already sets is kept", () => {
  const home = join(temporaryDirectory("launcher-render-"), "custom-home");
  const current = installTool(home);
  writeFileSync(join(home, "host.json"), "{}");
  assert.deepEqual(runLauncher(renderedIn(home), { ATOMAUT_HOME: "/set/home", ATOMAUT_HOST: "/set/host.json" }), [`${current}/src/bin.ts`, "/set/home", "/set/host.json"]);
});

test("a home with no host.json leaves ATOMAUT_HOST unset", () => {
  const home = join(temporaryDirectory("launcher-render-"), "custom-home");
  const current = installTool(home);
  assert.deepEqual(runLauncher(renderedIn(home), {}), [`${current}/src/bin.ts`, home, "unset"]);
});
