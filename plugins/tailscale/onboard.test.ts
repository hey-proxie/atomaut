// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `tailscale` is a stand-in that holds a serve config in memory
import { test } from "node:test";
import { fakePluginDependencies } from "../../src/plugins/fakes/dependencies.ts";
import type { OnboardStepDependencies } from "../../src/plugins/manifest.types.ts";
import type { PluginDependencies } from "../../src/plugins/manifest.ts";
import { NOT_ON_PATH, ONBOARD_STEPS, release, restore } from "./onboard.ts";
import { createTailscale, freshState } from "./stub-program.ts";
import type { TailscaleState } from "./stub.types.ts";
import assert from "node:assert/strict";

const NAME = "agents.tail1234.ts.net";
const SETTINGS = { uiPort: 4801, terminal: "http://127.0.0.1:7318/?ws={workspace}&pane={pane}" };

const dependenciesOf = (state: TailscaleState): PluginDependencies => fakePluginDependencies({ exec: createTailscale(state), env: { USER: "agent" } });
const freshDependencies = () => dependenciesOf(freshState());
const stepDependencies = (dependencies: PluginDependencies): OnboardStepDependencies => ({ ...dependencies, interactive: false, answered: true, ask: async () => "", askSecret: async () => "", writeFile: () => undefined, platform: "linux", home: "/home/agent", agentOrgHome: "/home/agent/.agent-org", flags: {} });
/** A Tailscale that serves this board's two entries, the page and the terminal, on the default tailnet ports. */
function boardServed(): TailscaleState {
  const state = freshState();
  state.web[`${NAME}:9443`] = { Handlers: { "/": { Proxy: "http://127.0.0.1:4801" } } };
  state.web[`${NAME}:9444`] = { Handlers: { "/": { Proxy: "http://127.0.0.1:7318" } } };
  return state;
}
const step = (name: string) => ONBOARD_STEPS.find((candidate) => candidate.name === name)!;

test("the plugin onboards in three steps, each with its explanation", () => {
  assert.deepEqual(ONBOARD_STEPS.map(({ name }) => name), ["tailscale installed", "tailscale operator", "tailnet ports"]);
  for (const each of ONBOARD_STEPS) assert.ok(each.explain.length > 0, each.name);
});

test("onboard says Tailscale is not on PATH, in the words it had, as a step that did not pass (A11-222), and says nothing when it is", async () => {
  const absent = fakePluginDependencies({ exec: () => ({ status: null, stdout: "", stderr: "ENOENT" }) });
  const installed = step("tailscale installed");
  assert.deepEqual(await installed.run({}, stepDependencies(absent)), { ok: false, detail: NOT_ON_PATH, summary: "Tailscale is not installed" });
  assert.match(NOT_ON_PATH, /^tailscale is not on PATH: the board and the terminal are served on the tailnet once Tailscale is installed and `tailscale up` has run/);
  const present = stepDependencies(dependenciesOf(freshState()));
  assert.deepEqual(await installed.run({}, present), { ok: true, detail: "" });
});

test("onboard says the operator command when Tailscale refuses this user's serve config, and nothing otherwise", async () => {
  const exec = createTailscale(freshState());
  const refuseStatus: PluginDependencies["exec"] = (file, arguments_) => (arguments_[0] === "serve" && arguments_[1] === "status" ? { status: 1, stdout: "", stderr: "Access denied: serve config denied" } : exec(file, arguments_));
  const refusing = fakePluginDependencies({ env: { USER: "agent" }, exec: refuseStatus });
  const operator = step("tailscale operator");
  const denied = await operator.run({}, stepDependencies(refusing));
  assert.equal(denied.ok, false);
  assert.equal(denied.summary, "Tailscale does not let you change what it serves");
  assert.match(denied.detail, /agent is not the operator of this machine's Tailscale.*run `sudo tailscale set --operator=agent`/);
  const fresh = stepDependencies(dependenciesOf(freshState()));
  assert.deepEqual(await operator.run({}, fresh), { ok: true, detail: "" });
  const noPath = stepDependencies(fakePluginDependencies({ exec: () => ({ status: null, stdout: "", stderr: "ENOENT" }) }));
  assert.deepEqual(await operator.run({}, noPath), { ok: true, detail: "" }, "no Tailscale: the first step already said so");
});

test("the ports step writes the default tailnetPorts when the block names none, keeps the block's own, and says a port that is taken", async () => {
  const answered = (dependencies: PluginDependencies, over: Partial<OnboardStepDependencies> = {}): OnboardStepDependencies => ({ ...stepDependencies(dependencies), ...over });
  const ports = step("tailnet ports");
  const written = await ports.run({}, answered(freshDependencies()));
  assert.deepEqual(written, { ok: true, detail: "", settings: { tailnetPorts: { ui: 9443, terminal: 9444 } } }, "a profile has the defaults written out, as it always did");
  const interactive = await ports.run({}, answered(freshDependencies(), { answered: false }));
  assert.deepEqual(interactive, { ok: true, detail: "", settings: {} }, "an interactive onboard leaves a block that names none alone, so a re-onboard changes no host file's meaning");
  const kept = await ports.run({ tailnetPorts: { ui: 9500 } }, stepDependencies(freshDependencies()));
  assert.deepEqual(kept, { ok: true, detail: "", settings: {} }, "a block that names ports keeps them");
  const state = freshState();
  state.web[`${NAME}:9443`] = { Handlers: { "/": { Proxy: "http://127.0.0.1:9999" } } };
  const taken = await step("tailnet ports").run(SETTINGS, stepDependencies(dependenciesOf(state)));
  assert.equal(taken.ok, false);
  assert.equal(taken.summary, "A tailnet port is already taken");
  assert.match(taken.detail, /port 9443 already serves http:\/\/127\.0\.0\.1:9999 on the tailnet/);
  const absent = await step("tailnet ports").run({}, stepDependencies(fakePluginDependencies({ exec: () => ({ status: null, stdout: "", stderr: "ENOENT" }) })));
  assert.deepEqual(absent, { ok: true, detail: "", settings: { tailnetPorts: { ui: 9443, terminal: 9444 } } }, "defaults are written for a profile whether or not Tailscale is installed yet");
});

test("release takes this board's two entries off the tailnet and no other, and says which", () => {
  const state = freshState();
  state.web[`${NAME}:9443`] = { Handlers: { "/": { Proxy: "http://127.0.0.1:4801" } } };
  state.web[`${NAME}:9444`] = { Handlers: { "/": { Proxy: "http://127.0.0.1:7318" } } };
  state.web[`${NAME}:8443`] = { Handlers: { "/": { Proxy: "http://127.0.0.1:8788" } } };
  state.web[`${NAME}:443`] = { Handlers: { "/webhook": { Proxy: "http://127.0.0.1:8787" } } };
  state.funnel[`${NAME}:443`] = true;
  const result = release(SETTINGS, dependenciesOf(state));
  assert.deepEqual(result, { ok: true, detail: "took this board's tailscale serve entries off the tailnet: ui (port 9443), terminal (port 9444)", settings: { released: [{ service: "ui", port: 9443, local: 4801 }, { service: "terminal", port: 9444, local: 7318 }] } });
  assert.deepEqual(Object.keys(state.web), [`${NAME}:8443`, `${NAME}:443`], "the trace pages and the event feed's Funnel are not this board's");
  assert.equal(state.funnel[`${NAME}:443`], true);
  assert.deepEqual(state.calls.filter((arguments_) => arguments_.includes("off")), [["serve", "--https=9443", "off"], ["serve", "--https=9444", "off"]], "each removal names one port");
});

test("release leaves a port that is free or another's alone, and says nothing when it removed nothing", () => {
  const state = freshState();
  state.web[`${NAME}:9443`] = { Handlers: { "/": { Proxy: "http://127.0.0.1:9999" } } };
  assert.deepEqual(release(SETTINGS, dependenciesOf(state)), { ok: true, detail: "" });
  assert.deepEqual(Object.keys(state.web), [`${NAME}:9443`], "another entry on the port is not removed");
  assert.equal(state.calls.some((arguments_) => arguments_.includes("off")), false);
});

test("release is refused by name when Tailscale cannot say what it serves, and removes nothing", () => {
  const stopped = freshState({ backend: "Stopped" });
  stopped.web[`${NAME}:9443`] = { Handlers: { "/": { Proxy: "http://127.0.0.1:4801" } } };
  const result = release(SETTINGS, dependenciesOf(stopped));
  assert.equal(result.ok, false);
  assert.match(result.detail, /cannot take the ui entry on tailnet port 9443 off: Tailscale is not Running/);
  assert.equal(Object.keys(stopped.web).length, 1);
  const missing = release(SETTINGS, fakePluginDependencies({ exec: () => ({ status: null, stdout: "", stderr: "ENOENT" }) }));
  assert.equal(missing.ok, false);
  assert.match(missing.detail, /tailscale is not on PATH/);
});

test("release is refused with the operator fix when Tailscale will not let this user remove the entry", () => {
  const state = freshState();
  state.web[`${NAME}:9443`] = { Handlers: { "/": { Proxy: "http://127.0.0.1:4801" } } };
  const exec = createTailscale(state);
  const refusing: PluginDependencies["exec"] = (file, arguments_) => (arguments_.includes("off") ? { status: 1, stdout: "", stderr: "Access denied: serve config denied" } : exec(file, arguments_));
  const result = release(SETTINGS, fakePluginDependencies({ exec: refusing, env: { USER: "agent" } }));
  assert.equal(result.ok, false);
  assert.match(result.detail, /cannot take the ui entry on tailnet port 9443 off: .*run `sudo tailscale set --operator=agent`/);
});

test("restore serves again exactly what release took off, so a change refused after the release leaves the tailnet as it was", () => {
  const state = boardServed();
  const before = structuredClone(state.web);
  const released = release(SETTINGS, dependenciesOf(state));
  assert.deepEqual(Object.keys(state.web), [], "released");
  const back = restore(SETTINGS, dependenciesOf(state), released);
  assert.equal(back.ok, true, back.detail);
  assert.match(back.detail, /put this board's tailscale serve entries back on the tailnet: ui \(port 9443\), terminal \(port 9444\)/);
  assert.deepEqual(state.web, before);
});

test("restore has nothing to serve when release removed nothing, and says nothing", () => {
  const state = freshState();
  const released = release(SETTINGS, dependenciesOf(state));
  assert.deepEqual(restore(SETTINGS, dependenciesOf(state), released), { ok: true, detail: "" });
  assert.equal(state.calls.some((arguments_) => arguments_.includes("--https=9443") && !arguments_.includes("status")), false);
});

test("release that cannot remove the second entry puts the first back, so a refusal leaves the tailnet as it was", () => {
  const state = boardServed();
  const before = structuredClone(state.web);
  const exec = createTailscale(state);
  const refusing: PluginDependencies["exec"] = (file, arguments_) => (arguments_.includes("--https=9444") && arguments_.includes("off") ? { status: 1, stdout: "", stderr: "busy" } : exec(file, arguments_));
  const result = release(SETTINGS, fakePluginDependencies({ exec: refusing, env: { USER: "agent" } }));
  assert.equal(result.ok, false);
  assert.match(result.detail, /cannot take the terminal entry on tailnet port 9444 off: .*; the entries already removed were put back/);
  assert.deepEqual(state.web, before);
});

test("HEY-410: onboard does not call a tailscale that a signal stopped missing, and the ports step says it was stopped", async () => {
  const stopped = fakePluginDependencies({ exec: () => ({ status: null, stdout: "", stderr: "", signal: "SIGTERM" }) });
  assert.deepEqual(await step("tailscale installed").run({}, stepDependencies(stopped)), { ok: true, detail: "" });
  const ports = await step("tailnet ports").run({}, stepDependencies(stopped));
  assert.deepEqual([ports.ok, ports.summary, ports.detail], [false, "Tailscale did not answer", "`tailscale status --json` was stopped by SIGTERM before it answered"]);
});
