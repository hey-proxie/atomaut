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
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/tmp-fixture.ts";
import "../packaging/host-units-project.ts";
import { installTool, renderedIn, shippedScriptText, homeHostConfig } from "./launcher-render.test.support.ts";

const { launcherText } = await import("../install/shell-command/launcher.ts");

/** The launcher's text for a host whose home is `home` and whose `tool` is `checkout`, with no `ATOMAUT_HOME`, so the install is `<home>/.atomaut`. */
const rendered = (home: string, checkout: string): string | null => shippedScriptText("atomaut", { host: { ...homeHostConfig(), home, tool: checkout }, env: {} } as never);

test("@@tool@@ renders as the current link when this machine has an installed tool", () => {
  const home = temporaryDirectory("launcher-render-");
  const current = join(home, ".atomaut", "tool", "current");
  mkdirSync(join(home, ".atomaut", "tool", "versions", "v0.306.0", "src"), { recursive: true });
  writeFileSync(join(home, ".atomaut", "tool", "versions", "v0.306.0", "src", "bin.ts"), "");
  symlinkSync("versions/v0.306.0", current);
  const text = rendered(home, "/home/agent/repos/agent-org");
  assert.ok(text?.includes(`exec node '${current}/src/bin.ts' "$@"`), text ?? "no text");
  assert.ok(!text?.includes("/home/agent/repos/agent-org"), "the checkout is not what it runs");
});

test("@@tool@@ renders as host.json's tool when there is no installed tool, as it always did", () => {
  const home = temporaryDirectory("launcher-render-");
  const text = rendered(home, "/home/agent/repos/agent-org");
  assert.ok(text?.includes(`exec node '/home/agent/repos/agent-org/src/bin.ts' "$@"`), text ?? "no text");
  assert.ok(!text?.includes(`${home}/.atomaut/tool/current`));
});

const codeLines = (text: string): string[] => text.split("\n").filter((line) => line !== "" && !line.startsWith("#"));

test("the launcher's code lines are the shim's, for the same home and current", () => {
  const home = join(temporaryDirectory("launcher-render-"), "custom-home");
  const current = installTool(home);
  assert.deepEqual(codeLines(renderedIn(home)), codeLines(launcherText({ agentOrgHome: home, current })));
});
