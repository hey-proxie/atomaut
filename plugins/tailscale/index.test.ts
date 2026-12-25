// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the plugin is handed a stand-in for `tailscale` and fake deps
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakePluginDeps as fakePluginDependencies } from "../../src/plugins/fakes/deps.ts";
import { loadActive } from "../../src/plugins/active.ts";
import { defaultCatalog, pluginNamed } from "../../src/plugins/registry.ts";
import { resolveProviders } from "../../src/ticket-mode/providers/providers.ts";
import { create, doctorChecks, onboardSteps, release } from "./index.ts";
import { createTailscale, freshState } from "./stub.ts";

test("the registry finds the plugin as the bundled exposure tailscale, from its manifest alone, and the manifest brings the settings the Settings page drew", () => {
  const plugin = pluginNamed(defaultCatalog(), "tailscale");
  assert.ok(plugin !== undefined);
  assert.deepEqual([plugin.concern, plugin.where, plugin.contract, plugin.entry], ["exposure", "bundled", "1.2", "index.ts"]);
  assert.deepEqual(Object.keys(plugin.settings), ["port", "uiPort", "terminal", "tailnetPorts", "tailnetPorts.ui", "tailnetPorts.terminal"]);
  for (const [name, entry] of Object.entries(plugin.settings)) assert.equal(entry.key, `tickets.providers.exposure.${name}`);
});

test("the tailnet ports' entries name the services that read them: the page and the terminal, and not the instance", () => {
  const plugin = pluginNamed(defaultCatalog(), "tailscale")!;
  for (const name of ["tailnetPorts", "tailnetPorts.ui", "tailnetPorts.terminal"]) assertReadByBothServices(plugin.settings[name].edit, name);
});

/**
 * Checks that the `edit` rule of the setting `name` names the page and the terminal as what reads it.
 * @param edit the setting's edit rule
 * @param name the setting's name
 */
function assertReadByBothServices(edit: NonNullable<ReturnType<typeof pluginNamed>>["settings"][string]["edit"], name: string): void {
  assert.ok(edit.editable);
  assert.equal(edit.unit, "atomaut-ui.service and atomaut-terminal.service", name);
}

test("the plugin has no dependencies and its entry exports what the loader needs, and release", () => {
  assert.equal(typeof create, "function");
  assert.equal(typeof doctorChecks, "function");
  assert.equal(typeof release, "function");
  assert.deepEqual(onboardSteps.map(({ name }) => name), ["tailscale installed", "tailscale operator", "tailnet ports"]);
});

test("the loader builds the plugin's exposure for a host that names it, with the block's own ports", async () => {
  const providers = resolveProviders({ tickets: { providers: { exposure: { provider: "tailscale", tailnetPorts: { ui: 9500, terminal: 9501 } } } } });
  const tailscale = createTailscale(freshState());
  const active = await loadActive(providers, defaultCatalog(), { deps: fakePluginDependencies({ exec: tailscale, env: { USER: "agent" } }), blocks: ["exposure"] });
  const exposure = active.exposure();
  assert.deepEqual(exposure.ports(), { ui: 9500, terminal: 9501 });
  assert.equal(await exposure.machineName(), "agents.tail1234.ts.net");
});

test("the doctor rows are the plugin's, and a host that names a stopped Tailscale fails its row", async () => {
  const stopped = createTailscale(freshState({ backend: "Stopped" }));
  const rows = await doctorChecks({ uiPort: 4748 }, fakePluginDependencies({ exec: stopped }));
  assert.deepEqual(rows.map(({ name, ok }) => [name, ok]), [["tailscale", false]]);
});
