// no-token: none -- the launcher is rendered from the shipped template into text; nothing is installed, and the only files are in a temporary home
/**
 * AN ORG HOST'S `agent-org` LAUNCHER RUNS THE INSTALLED TOOL (A11-285).
 *
 * host.json's `tool` is a checkout that `update-tool` moves, while every unit runs `<agent-org home>/tool/current`. A launcher rendered with the checkout was a second version of the tool on every
 * agent's PATH, and the doctor's `agent-org command` row would fail on that host for good. So `@@tool@@` renders as `current` when this machine has one, and as host.json's `tool` when it has not.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpDir } from "../lib/tmp-fixture.ts";
import "../packaging/host-units-project.ts"; // FIRST of the tool imports: it makes a fixture project the tool's before `host-units.ts` resolves one (#3233)

const { shippedScriptText } = await import("./shipped-unit-texts-and-declarations.ts");
const { homeHostConfig } = await import("../host-config.ts");
const { launcherText } = await import("../install/launcher.ts");

/** The launcher's text for a host whose home is `home` and whose `tool` is `checkout`, with no `AGENT_ORG_HOME`, so the install is `<home>/.agent-org`. */
const rendered = (home: string, checkout: string): string | null => shippedScriptText("agent-org", { host: { ...homeHostConfig(), home, tool: checkout }, env: {} } as never);

test("@@tool@@ renders as the current link when this machine has an installed tool", () => {
  const home = tmpDir("launcher-render-");
  const current = join(home, ".agent-org", "tool", "current");
  mkdirSync(join(home, ".agent-org", "tool", "versions", "v0.306.0", "src"), { recursive: true });
  writeFileSync(join(home, ".agent-org", "tool", "versions", "v0.306.0", "src", "bin.ts"), "");
  symlinkSync("versions/v0.306.0", current);
  const text = rendered(home, "/home/agent/repos/agent-org");
  assert.ok(text?.includes(`exec node '${current}/src/bin.ts' "$@"`), text ?? "no text");
  assert.ok(!text?.includes("/home/agent/repos/agent-org"), "the checkout is not what it runs");
});

test("@@tool@@ renders as host.json's tool when there is no installed tool, as it always did", () => {
  const home = tmpDir("launcher-render-");
  const text = rendered(home, "/home/agent/repos/agent-org");
  assert.ok(text?.includes(`exec node '/home/agent/repos/agent-org/src/bin.ts' "$@"`), text ?? "no text");
  assert.ok(!text?.includes(`${home}/.agent-org/tool/current`));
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

/** The launcher for a host whose agent-org home is `agentOrgHome` (named by `AGENT_ORG_HOME`, as an org host that is not at `~/.agent-org` does). */
const renderedIn = (agentOrgHome: string): string => {
  const text = shippedScriptText("agent-org", { host: { ...homeHostConfig(), home: tmpDir("launcher-render-home-"), tool: "/checkout" }, env: { AGENT_ORG_HOME: agentOrgHome } } as never);
  assert.ok(text !== null, "the launcher is rendered");
  return text;
};

/**
 * Runs the launcher under `sh` with a stand-in `node` first on PATH, which prints its first argument and the two variables, `unset` when one is not set.
 * @param text the launcher's text
 * @param env the whole environment but PATH
 * @returns the lines the stand-in printed
 */
function runLauncher(text: string, env: Record<string, string>): string[] {
  const dir = tmpDir("launcher-run-");
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin", "node"), '#!/bin/sh\nprintf \'%s\\n\' "$1" "${AGENT_ORG_HOME-unset}" "${AGENT_ORG_HOST-unset}"\n');
  chmodSync(join(dir, "bin", "node"), 0o755);
  writeFileSync(join(dir, "launcher"), text);
  const run = spawnSync("/bin/sh", [join(dir, "launcher")], { cwd: dir, encoding: "utf8", env: { PATH: `${join(dir, "bin")}:/usr/bin:/bin`, ...env } });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trimEnd().split("\n");
}

const codeLines = (text: string): string[] => text.split("\n").filter((line) => line !== "" && !line.startsWith("#"));

test("the launcher's code lines are the shim's, for the same home and current", () => {
  const home = join(tmpDir("launcher-render-"), "custom-home");
  const current = installTool(home);
  assert.deepEqual(codeLines(renderedIn(home)), codeLines(launcherText({ agentOrgHome: home, current })));
});

test("a shell with neither variable set starts the tool in the launcher's home and host file", () => {
  const home = join(tmpDir("launcher-render-"), "custom-home");
  const current = installTool(home);
  writeFileSync(join(home, "host.json"), "{}");
  assert.deepEqual(runLauncher(renderedIn(home), {}), [`${current}/src/bin.ts`, home, join(home, "host.json")]);
});

test("a home or host file the shell already sets is kept", () => {
  const home = join(tmpDir("launcher-render-"), "custom-home");
  const current = installTool(home);
  writeFileSync(join(home, "host.json"), "{}");
  assert.deepEqual(runLauncher(renderedIn(home), { AGENT_ORG_HOME: "/set/home", AGENT_ORG_HOST: "/set/host.json" }), [`${current}/src/bin.ts`, "/set/home", "/set/host.json"]);
});

test("a home with no host.json leaves AGENT_ORG_HOST unset", () => {
  const home = join(tmpDir("launcher-render-"), "custom-home");
  const current = installTool(home);
  assert.deepEqual(runLauncher(renderedIn(home), {}), [`${current}/src/bin.ts`, home, "unset"]);
});
