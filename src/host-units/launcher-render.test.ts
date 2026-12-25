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
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/tmp-fixture.ts";
import "../packaging/host-units-project.ts";

const { shippedScriptText } = await import("./shipped-unit-texts-and-declarations.ts");
const { homeHostConfig } = await import("../host/host-config.ts");
const { launcherText } = await import("../install/shell-command/launcher.ts");

/** The launcher's text for a host whose home is `home` and whose `tool` is the agent-org checkout, with no `ATOMAUT_HOME`, so the install is `<home>/.atomaut`. */
const rendered = (home: string): string | null => shippedScriptText("atomaut", { host: { ...homeHostConfig(), home, tool: "/home/agent/repos/agent-org" }, env: {} } as never);

test("@@tool@@ renders as the current link when this machine has an installed tool", () => {
  const home = temporaryDirectory("launcher-render-");
  const current = join(home, ".atomaut", "tool", "current");
  mkdirSync(join(home, ".atomaut", "tool", "versions", "v0.306.0", "src"), { recursive: true });
  writeFileSync(join(home, ".atomaut", "tool", "versions", "v0.306.0", "src", "bin.ts"), "");
  symlinkSync("versions/v0.306.0", current);
  const text = rendered(home);
  assert.ok(text?.includes(`exec node '${current}/src/bin.ts' "$@"`), text ?? "no text");
  assert.ok(!text?.includes("/home/agent/repos/agent-org"), "the checkout is not what it runs");
});

test("@@tool@@ renders as host.json's tool when there is no installed tool, as it always did", () => {
  const home = temporaryDirectory("launcher-render-");
  const text = rendered(home);
  assert.ok(text?.includes(`exec node '/home/agent/repos/agent-org/src/bin.ts' "$@"`), text ?? "no text");
  assert.ok(!text?.includes(`${home}/.atomaut/tool/current`));
});

/**
 * An installed tool under `<agentOrgHome>/tool`, whose `current` is `versions/v0.306.0` (A11-586 tests the launcher's home and host file below).
 * @param agentOrgHome the home to install into
 * @returns the `current` link
 */
function installTool(agentOrgHome: string): string {
  const version = join(agentOrgHome, "tool", "versions", "v0.306.0");
  mkdirSync(join(version, "src"), { recursive: true });
  writeFileSync(join(version, "src", "bin.ts"), "");
  const current = join(agentOrgHome, "tool", "current");
  symlinkSync("versions/v0.306.0", current);
  return current;
}

/** The launcher for a host whose agent-org home is `agentOrgHome` (named by `ATOMAUT_HOME`, as an org host that is not at `~/.atomaut` does). */
const renderedIn = (agentOrgHome: string): string => {
  const text = shippedScriptText("atomaut", { host: { ...homeHostConfig(), home: temporaryDirectory("launcher-render-home-"), tool: "/checkout" }, env: { ATOMAUT_HOME: agentOrgHome } } as never);
  assert.ok(text !== null, "the launcher is rendered");
  return text;
};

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

const codeLines = (text: string): string[] => text.split("\n").filter((line) => line !== "" && !line.startsWith("#"));

test("the launcher's code lines are the shim's, for the same home and current", () => {
  const home = join(temporaryDirectory("launcher-render-"), "custom-home");
  const current = installTool(home);
  assert.deepEqual(codeLines(renderedIn(home)), codeLines(launcherText({ agentOrgHome: home, current })));
});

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
