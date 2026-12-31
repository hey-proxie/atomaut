/**
 * THE PLUGIN AS CORE USES IT (A11-161): the registry finds it from its manifest under the name `atomic`, its doctor rows are the gate's check, Codex's and Codex's trust of the host file's repositories, and its onboard steps say what is left of Codex (asking nothing) and trust the host file's repositories (A11-221).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { present } from "../../src/lib/present.ts";
import { fakePluginDependencies } from "../../src/plugins/fakes/dependencies.ts";
import { gateHelpers } from "../../src/plugins/handed-to-plugins/reviewing-gate.ts";
import type { ExecResult, PluginDependencies } from "../../src/plugins/manifest/dependencies.types.ts";
import type { OnboardStepDependencies } from "../../src/plugins/manifest/module.types.ts";
import type { ReviewerHelpers } from "../../src/plugins/manifest/reviewer.types.ts";
import { defaultCatalog, pluginNamed } from "../../src/plugins/registry.ts";
import * as plugin from "./index.ts";
import { doctorChecks, onboardSteps } from "./index.ts";
import type { ExecScript } from "./index.types.ts";

/** The gate as doctor sees it: it loads, or refuses with `refusal`, and no module is read; nor is any session of Codex's. */
const gate = (refusal: string | null = null): ReviewerHelpers => ({ ...gateHelpers(), loadGate: async () => undefined, gateRefusal: () => refusal, codex: { ...gateHelpers().codex, said: async () => ({ line: "Codex: read", state: "read" }) } });

/** `which codex` finds `path`, or nothing when `missing` is set, and `codex login status` exits `status`, or cannot run when `cannot` is set. Any other program cannot start. */
const exec = ({ missing = false, path = "/home/me/.local/bin/codex", status = 0, cannot = false }: ExecScript = {}) => (file: string, arguments_: readonly string[]): ExecResult => {
  if (file === "which" && arguments_[0] === "codex") return missing ? { status: 1, stdout: "", stderr: "" } : { status: 0, stdout: `${path}\n`, stderr: "" };
  if (file === "codex" && arguments_.join(" ") === "login status") return { status: cannot ? null : status, stdout: "", stderr: "" };
  return { status: null, stdout: "", stderr: `${file} cannot start` };
};

const dependenciesOf = (over: Partial<PluginDependencies> = {}): PluginDependencies => fakePluginDependencies({ reviewing: gate(), exec: exec(), ...over });

test("the registry finds the plugin as the bundled reviewer `atomic`, from the folder atomic-reviewer, by its manifest's agentOrg.name, with no setting and no tooling", () => {
  const found = pluginNamed(defaultCatalog(), "atomic");
  assert.ok(found !== undefined);
  assert.deepEqual([found.concern, found.where, found.contract, found.entry], ["reviewer", "bundled", "2.9", "index.ts"]);
  assert.match(found.dir ?? "", /\/plugins\/atomic-reviewer$/);
  assert.equal(pluginNamed(defaultCatalog(), "atomic-reviewer"), undefined, "the folder's name is not the plugin's");
  assert.deepEqual(Object.keys(found.settings), ["fallbackEngine", "fallbackModel"], "`required` is the reviewer concern's, which core holds, and not the plugin's");
  assert.deepEqual([found.tooling.mcpServers, found.tooling.connectors, found.tooling.skills], [[], [], []], "the reviewer runs Codex through the gate, not an MCP server");
});

test("the plugin has no release: disabling the reviewer stops new starts only, and a reviewer still running finishes and posts", () => {
  assert.equal("release" in plugin, false);
  assert.equal("restore" in plugin, false);
});

test("doctor: the gate loads and Codex is installed and logged in are two passing rows, in the words doctor always used", async () => {
  const rows = await doctorChecks({}, dependenciesOf());
  assert.deepEqual(rows.map(({ name, ok, detail }) => [name, ok, detail]), [["reviewer gate", true, "the gate's modules load"], ["codex", true, "/home/me/.local/bin/codex, logged in"], ["codex trust", true, "the host file names no repositories, so Codex has none to trust"], ["codex limits", true, "Codex: read"]]);
});

test("doctor: a gate that does not load fails its row, with what it names, and the reviewer starts none until it does", async () => {
  const [row] = await doctorChecks({}, dependenciesOf({ reviewing: gate("the gate's modules do not load") }));
  assert.deepEqual([row.name, row.ok, row.detail, row.fix], ["reviewer gate", false, "the gate's modules do not load", "fix what it names: no reviewer starts while the gate does not load"]);
});

test("doctor: Codex missing from PATH, logged out, or unable to run `codex login status` each fails the codex row with the one thing to do", async () => {
  const [, missing] = await doctorChecks({}, dependenciesOf({ exec: exec({ missing: true }) }));
  assert.deepEqual([missing.ok, missing.detail, missing.fix], [false, "`codex` is not on PATH, so the atomic reviewer cannot run", "install Codex (`npm install -g @openai/codex`), then run `codex login`"]);
  const [, loggedOut] = await doctorChecks({}, dependenciesOf({ exec: exec({ status: 1 }) }));
  assert.deepEqual([loggedOut.ok, loggedOut.detail, loggedOut.fix], [false, "Codex is not logged in", "run `codex login`, then `atomaut doctor` again"]);
  const [, cannot] = await doctorChecks({}, dependenciesOf({ exec: exec({ cannot: true }) }));
  assert.deepEqual([cannot.ok, cannot.detail], [false, "/home/me/.local/bin/codex could not run `codex login status`"]);
});

test("A11-500: Codex missing is left for a person as frozen, since Codex has a pin, and a login as access; a passing row carries no repair", async () => {
  const [, missing] = await doctorChecks({}, dependenciesOf({ exec: exec({ missing: true }) }));
  assert.deepEqual([missing.repair?.item, "run" in (missing.repair ?? {})], ["frozen", false]);
  for (const options of [{ status: 1 }, { cannot: true }] as const) {
    const [, loggedOut] = await doctorChecks({}, dependenciesOf({ exec: exec(options) }));
    assert.deepEqual([loggedOut.repair?.item, "run" in (loggedOut.repair ?? {})], ["access", false], JSON.stringify(options));
  }
  const [, working] = await doctorChecks({}, dependenciesOf({ exec: exec({ status: 0 }) }));
  assert.equal(working.repair, undefined);
});

const refused = async (): Promise<string> => { throw new Error("the Codex step asks nothing"); };

/**
 * What an onboard step is given: no prompt answers, since the step asks nothing.
 * @param over the PluginDependencies fields one test sets; the rest come from `dependenciesOf`.
 */
function stepDependencies(over: Partial<PluginDependencies> = {}): OnboardStepDependencies {
  return { ...dependenciesOf(over), interactive: true, answered: false, ask: refused, askSecret: refused, writeFile: () => undefined, platform: "linux", home: "/home/me", agentOrgHome: "/home/me/.agent-org", flags: {} };
}

test("onboard: the codex step, which never prompts, says Codex is installed and logged in as done, and answers ok", async () => {
  assert.deepEqual(onboardSteps.map(({ name }) => name), ["codex", "codex trust"]);
  const answer = await onboardSteps[0].run({}, stepDependencies());
  assert.deepEqual(answer, { ok: true, detail: "Codex is installed: done\nCodex is logged in: done" });
});

test("onboard: Codex missing, or installed and logged out, answers ok false and says what is left, in onboard's own words", async () => {
  const missing = await onboardSteps[0].run({}, stepDependencies({ exec: exec({ missing: true }) }));
  assert.deepEqual(missing, { ok: false, detail: "install Codex, which the atomic reviewer runs on: `npm install -g @openai/codex`\nlog in to Codex: `codex login`, with the account the reviewer should use" });
  const loggedOut = await onboardSteps[0].run({}, stepDependencies({ exec: exec({ status: 1 }) }));
  assert.deepEqual(loggedOut, { ok: false, detail: "Codex is installed: done\nlog in to Codex: `codex login`, with the account the reviewer should use" });
});

test("a bundled plugin declares no dependencies", () => {
  assert.equal(readFileSync(new URL("package.json", import.meta.url), "utf8").includes('"dependencies"'), false);
});

const stopped = (file: string): ExecResult => (file === "which" ? { status: null, stdout: "", stderr: "", signal: "SIGTERM" } : { status: 0, stdout: "", stderr: "" });

test("HEY-410: a `which` that gave no answer does not say Codex or Claude Code is not on PATH", async () => {
  const rows = await doctorChecks({ fallbackEngine: "claude" }, dependenciesOf({ exec: stopped }));
  const row = (name: string) => present(rows.find((each) => each.name === name), "the doctor check row of the named tool");
  assert.deepEqual([row("codex").detail, row("codex").fix, row("codex").repair], ["`which codex` did not answer, so it is not known whether Codex is installed", "run `atomaut doctor` again", undefined]);
  assert.equal(row("second review engine").detail, "`which claude` did not answer, so it is not known whether Claude Code is installed");
  const answer = await onboardSteps[0].run({}, stepDependencies({ exec: stopped }));
  assert.deepEqual(answer, { ok: false, detail: "`which codex` did not answer, so it is not known whether Codex is installed: run `atomaut onboard` again" });
});

test("HEY-410: `which codex` is asked once, so an answer that was cut is not turned into not on PATH by a later one", async () => {
  let asked = 0;
  const cutOnce = (file: string): ExecResult => (file === "which" && ++asked === 1 ? { status: null, stdout: "", stderr: "", signal: "SIGTERM" } : { status: 1, stdout: "", stderr: "" });
  const checks = await doctorChecks({}, dependenciesOf({ exec: cutOnce }));
  const row = present(checks.find((each) => each.name === "codex"), "the doctor check row named codex");
  assert.deepEqual([asked, row.detail], [1, "`which codex` did not answer, so it is not known whether Codex is installed"]);
});
