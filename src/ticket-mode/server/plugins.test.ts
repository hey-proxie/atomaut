/**
 * Tests of the plugins page: the concerns it lists, Disable and Enable, Install and Uninstall, and the refusal of an action.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { board } from "./board-fixture.ts";
import type { ErrorBody } from "./http-access.types.ts";
import type { Acted, PluginRef, PluginsView } from "./plugins.types.ts";

const FRESH_BLOCKS = { tracker: { provider: "linear", enabled: true }, codeHost: { provider: "github", enabled: true }, exposure: { provider: "tailscale", port: 5000 } };
/**
 * What the page reads of the plugins, and what it sends an action.
 * @param served the board the page reads its plugins from
 */
const readPlugins = async (served: ReturnType<typeof pluginsBoard>) => {
  const [, view] = await served.api("GET", "/api/plugins", { body: {} }) as [number, PluginsView];
  return view;
};
/**
 * A board over a scratch host file, with the plugins' seam replaced so no plugin module is imported and no program runs.
 * @param providers the blocks the scratch host file declares under tickets.providers
 */
function pluginsBoard(providers: Record<string, unknown>) {
  const directory = temporaryDirectory("ticket-server-plugins-");
  const hostPath = join(directory, "host.json");
  const text = (blocks: Record<string, unknown>) => `${JSON.stringify({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: directory, tickets: { providers: blocks } }, null, 2)}\n`;
  writeFileSync(hostPath, text(providers));
  const released: string[] = [];
  const plugins = {
    load: async () => ({ loaded: [], unbuilt: [], refusals: [] }),
    messaging: { state: async () => ({ provider: null, why: "this machine declares no project, so messaging is not configured" }) as const, checks: async () => [] },
    version: "v1.2.3",
    outgoing: async (plugin: PluginRef) => ({ machineName: null, release: () => { released.push(plugin.name); return { ok: true, detail: "" }; } }),
  };
  return { ...board({ port: 4747, ticketSettings: {}, extra: { hostPath, plugins } }), hostPath, released, text, plugins };
}
const actOn = async <T = Acted>(b: ReturnType<typeof pluginsBoard>, body: Record<string, unknown>) => await b.api("POST", "/api/plugins/action", { body }) as [number, T];
/**
 * What an action the instance refuses answers: a 400, and the sentence.
 * @param served the board the action is sent to
 * @param body the action's fields, as the page sends them
 */
async function refusalOf(served: ReturnType<typeof pluginsBoard>, body: Record<string, unknown>): Promise<string> {
  const [status, answer] = await actOn<ErrorBody>(served, body);
  assert.equal(status, 400);
  return answer.error;
}
/**
 * What an action the instance carries out says it did: a 200, and the sentence.
 * @param served the board the action is sent to
 * @param body the action's fields, as the page sends them
 */
async function saidBy(served: ReturnType<typeof pluginsBoard>, body: Record<string, unknown>): Promise<string> {
  const [status, done] = await actOn(served, body);
  assert.equal(status, 200);
  return done.said;
}
/** A board over the fresh blocks, with the plugins read once and the base of the host file the page would send back. */
async function opened() {
  const served = pluginsBoard(FRESH_BLOCKS);
  const view = await readPlugins(served);
  return { served, view, base: view.bases["host.json"] };
}
const entryOf = (view: PluginsView, name: string) => present(view.concerns.flatMap((concern) => concern.plugins).find((plugin) => plugin.name === name), "the plugin of the given name");

test("A11-163: GET /api/plugins answers every concern in order with each plugin's name, version, contract and state, from the block that names it", async () => {
  const served = pluginsBoard(FRESH_BLOCKS);
  const [status, view] = await served.api("GET", "/api/plugins", { body: {} }) as [number, PluginsView];
  assert.equal(status, 200);
  assert.deepEqual(view.concerns.map(({ concern }) => concern), ["tracker", "codeHost", "publisher", "reviewer", "exposure", "messaging"]);
  assert.deepEqual(["linear", "github", "tailscale", "local", "slack"].map((name) => { const plugin = entryOf(view, name); return [name, plugin.version, plugin.contract, plugin.state]; }),
    [["linear", "v1.2.3", "1.16", "enabled"], ["github", "v1.2.3", "5.22", "enabled"], ["tailscale", "v1.2.3", "1.2", "enabled"], ["local", "v1.2.3", "1.1", "not installed"], ["slack", "v1.2.3", "1.1", "not installed"]]);
  assert.equal(view.concerns.find(({ concern }) => concern === "publisher")?.empty?.text, "None");
  assert.deepEqual(Object.keys(view.bases), ["host.json"], "this machine declares no project, so only the host file has a base");
  assert.equal(view.note, null);
  assert.doesNotMatch(JSON.stringify(view), /lin_api_|BEGIN .*PRIVATE KEY/, "no secret is in the answer, only the commands that set one");
});

test("A11-163: the Plugins call does not wait on the rest of the page: /api/settings answers while the plugins are still loading, and fails alone", async () => {
  const served = pluginsBoard(FRESH_BLOCKS);
  const { promise: gate, resolve: release }: PromiseWithResolvers<void> = Promise.withResolvers();
  const stuck = board({ port: 4747, ticketSettings: {}, extra: { hostPath: served.hostPath, plugins: { ...served.plugins, load: async () => { await gate; return { loaded: [], unbuilt: [], refusals: [] }; } } } });
  const pending = stuck.api("GET", "/api/plugins", { body: {} });
  const [status] = await stuck.api("GET", "/api/settings", { body: {} }) as [number, unknown];
  assert.equal(status, 200, "the settings are read while the plugins are not");
  release();
  const [pendingStatus] = await pending;
  assert.equal(pendingStatus, 200);
  const broken = board({ port: 4747, ticketSettings: {}, extra: { hostPath: served.hostPath, plugins: { ...served.plugins, load: async () => { throw new Error("loader down"); } } } });
  await assert.rejects(broken.api("GET", "/api/plugins", { body: {} }), /loader down/);
  const [settingsStatus] = await broken.api("GET", "/api/settings", { body: {} });
  assert.equal(settingsStatus, 200, "a failed Plugins call leaves the settings readable");
});

test("A11-163: Disable and Enable round trip through the host file, keep the person's notes, and say the change is in force when the board restarts", async () => {
  const served = pluginsBoard(FRESH_BLOCKS);
  const view = await readPlugins(served);
  const [status, off] = await actOn(served, { action: "disable", name: "tailscale", base: view.bases["host.json"] });
  assert.equal(status, 200);
  assert.match(off.said, /^disabled tailscale: the board is served on loopback only, and its settings are kept for `enable`$/);
  assert.match(off.inForce.join(" "), /^in force after the instance, the page and the terminal restart/, "the exposure says what must restart");
  assert.equal(JSON.parse(readFileSync(served.hostPath, "utf8")).tickets.providers.exposure.enabled, false);
  assert.equal(JSON.parse(readFileSync(served.hostPath, "utf8")).tickets.providers.exposure.port, 5000, "its settings are kept");
  assert.ok(existsSync(`${served.hostPath}.bak`), "the file before the change is kept beside it");
  assert.deepEqual(served.released, ["tailscale"], "the plugin was released while it was still the enabled one");
  const after = await readPlugins(served);
  assert.equal(entryOf(after, "tailscale").state, "disabled");
  const [, on] = await actOn(served, { action: "enable", name: "tailscale", base: after.bases["host.json"] });
  assert.match(on.said, /^enabled tailscale/);
  assert.equal(JSON.parse(readFileSync(served.hostPath, "utf8")).tickets.providers.exposure.enabled, true);
});

test("A11-161: the Settings page lists slack and atomic with their folders and states, and Disable and Enable of each round trip through the host file, with the settings kept: no core change", async () => {
  const publish = { provider: "slack", run: "post {prs} into {dir}", connectors: ["^mcp__chat__send"] };
  const served = pluginsBoard({ ...FRESH_BLOCKS, publish, reviewer: { provider: "atomic" } });
  const view = await readPlugins(served);
  assert.deepEqual(["slack", "atomic"].map((name) => { const plugin = entryOf(view, name); return [name, plugin.where, plugin.contract, plugin.state]; }),
    [["slack", "plugins/slack", "1.1", "enabled"], ["atomic", "plugins/atomic-reviewer", "2.9", "enabled"]]);
  const hostBlock = (block: string) => JSON.parse(readFileSync(served.hostPath, "utf8")).tickets.providers[block];
  const off = await saidBy(served, { action: "disable", name: "slack", base: view.bases["host.json"] });
  assert.match(off, /^disabled slack: the board publishes nothing, and its settings are kept for `enable`$/);
  assert.deepEqual(hostBlock("publish"), { ...publish, enabled: false }, "disabled, with its run and connectors kept");
  const after = await readPlugins(served);
  assert.equal(entryOf(after, "slack").state, "disabled");
  assert.match(await saidBy(served, { action: "enable", name: "slack", base: after.bases["host.json"] }), /^enabled slack: it is the publisher again, with the settings it kept$/);
  assert.deepEqual(hostBlock("publish"), { ...publish, enabled: true });
  const reviewer = await readPlugins(served);
  assert.match(await saidBy(served, { action: "disable", name: "atomic", base: reviewer.bases["host.json"] }), /^disabled atomic: the board starts no reviewer, and its settings are kept for `enable`$/);
  assert.deepEqual(hostBlock("reviewer"), { provider: "atomic", enabled: false });
  assert.equal(entryOf(await readPlugins(served), "atomic").state, "disabled");
});

test("A11-163: disabling the only tracker is refused with the CLI's sentence naming it, and nothing is written", async () => {
  const served = pluginsBoard(FRESH_BLOCKS);
  const before = readFileSync(served.hostPath, "utf8");
  const view = await readPlugins(served);
  const refused = await refusalOf(served, { action: "disable", name: "linear", base: view.bases["host.json"] });
  assert.equal(refused, "linear is the only tracker, and exactly one tracker must be enabled: it cannot be disabled");
  assert.equal(readFileSync(served.hostPath, "utf8"), before);
  assert.equal(existsSync(`${served.hostPath}.bak`), false, "no backup either: nothing was written");
  assert.equal(entryOf(view, "linear").controls.refused.disable, refused, "and the page was told the same sentence beforehand");
});

test("A11-163: Install of a plugin that takes a block another holds is the switch, asks to be confirmed, keeps the settings both declare and releases the plugin it leaves", async () => {
  const { served, view, base } = await opened();
  assert.match(await refusalOf(served, { action: "install", name: "local", base }), /^install local needs the person's confirmation first/);
  assert.equal(JSON.parse(readFileSync(served.hostPath, "utf8")).tickets.providers.exposure.provider, "tailscale", "nothing changed");
  assert.match(entryOf(view, "local").controls.confirm.install ?? "", /^Install local\? It replaces tailscale as the exposure: no setting is lost\.$/);
  assert.match(await saidBy(served, { action: "install", name: "local", base, confirmed: true }), /^switched the exposure from tailscale to local, keeping port/);
  const block = JSON.parse(readFileSync(served.hostPath, "utf8")).tickets.providers.exposure;
  assert.deepEqual([block.provider, block.enabled, block.port], ["local", true, 5000]);
  assert.deepEqual(served.released, ["tailscale"]);
});

test("A11-163: Uninstall is confirmed first, then removes the block so the concern takes its default", async () => {
  const { served, view, base } = await opened();
  assert.match(await refusalOf(served, { action: "uninstall", name: "tailscale", base }), /needs the person's confirmation first/);
  assert.match(entryOf(view, "tailscale").controls.confirm.uninstall ?? "", /^Uninstall tailscale\? Its block is removed, with its settings/);
  assert.match(await saidBy(served, { action: "uninstall", name: "tailscale", base, confirmed: true }), /^uninstalled tailscale: the exposure falls back to its default, local/);
  assert.equal("exposure" in JSON.parse(readFileSync(served.hostPath, "utf8")).tickets.providers, false);
  assert.equal(entryOf(await readPlugins(served), "tailscale").state, "not installed");
});

test("A11-163: an action sent for a file that changed since the page read it is refused, and nothing is written or released", async () => {
  const { served, base } = await opened();
  writeFileSync(served.hostPath, served.text({ ...FRESH_BLOCKS, exposure: { provider: "tailscale", port: 5001 } }));
  const changed = readFileSync(served.hostPath, "utf8");
  assert.equal(await refusalOf(served, { action: "disable", name: "tailscale", base }), "the file changed since you looked: read it again");
  assert.equal(readFileSync(served.hostPath, "utf8"), changed);
  assert.deepEqual(served.released, [], "the plugin was not released for a change that was refused");
});

test("A11-163: an action is refused by name when its words are wrong: an unknown action, a plugin that does not exist, a missing base", async () => {
  const { served, base } = await opened();
  const answer = (body: Record<string, unknown>) => actOn<ErrorBody>(served, body);
  const [, unknownAction] = await answer({ action: "delete", name: "linear", base });
  assert.match(unknownAction.error, /^action must be one of install, enable, disable, uninstall/);
  const [, unknownPlugin] = await answer({ action: "enable", name: "nope", base });
  assert.match(unknownPlugin.error, /^no plugin is named nope/);
  const [, missingBase] = await answer({ action: "enable", name: "tailscale" });
  assert.match(missingBase.error, /^base must be the hash of the file as you read it/);
  const [, inMemory] = await answer({ action: "install", name: "fake-exposure", base });
  assert.match(inMemory.error, /fake-exposure is an in-memory exposure for core's tests/);
});

test("A11-163: a host file the reader refuses is said in the plugins' answer, which then shows the defaults and carries no settings of the messaging key", async () => {
  const served = pluginsBoard(FRESH_BLOCKS);
  writeFileSync(served.hostPath, JSON.stringify({ clones: {}, tickets: { providers: { tracker: { provider: "jira" } } } }));
  const refusing = await readPlugins(served);
  assert.match(refusing.note ?? "", /^the host file is refused, so the plugins are shown as their defaults: /);
  const pasted = board({ port: 4747, ticketSettings: {}, extra: { hostPath: served.hostPath, plugins: { ...served.plugins, messaging: { state: async () => ({ provider: "telegram", enabled: true, settings: { pasted: "123:SECRET-TOKEN" } }), checks: async () => [] } } } });
  const [, answer] = await pasted.api("GET", "/api/plugins", { body: {} }) as [number, PluginsView];
  assert.doesNotMatch(JSON.stringify(answer), /SECRET-TOKEN/, "a key pasted into the messaging key is never sent to the page");
});
