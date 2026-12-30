import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { resolveProviders } from "../ticket-mode/providers/providers.ts";
import { FAKES } from "./built-in.ts";
import { buildCatalog, defaultCatalog, doesOwnConnector, isTrackerConnector, pluginNamed, pluginsOfConcern, trackerWritingOf } from "./registry.ts";
import { catalogOf, manifest, refusalFor, refusalOf, ROOT, writing } from "./registry/manifest-catalog.test.support.ts";

test("with no bundled plugin the catalog is the fakes alone, each tagged with where its code lives", () => {
  const catalog = catalogOf({});
  assert.deepEqual(catalog.plugins.map(({ name, concern, where }) => `${name}:${concern}:${where}`), FAKES.map(({ name, concern }) => `${name}:${concern}:fake`));
  assert.deepEqual(FAKES.map(({ name }) => name), ["fake-tracker", "fake-codeHost", "fake-publisher", "fake-reviewer", "fake-exposure", "fake-messaging"]);
  assert.deepEqual(catalog.refusals, []);
});

test("a bundled package with an agentOrg field is a plugin, read without importing any code, and listed before the built-ins", () => {
  const tooling = { mcpServers: ["example"], connectors: ["^mcp__example__"], skills: ["a11ign:example"] };
  const catalog = catalogOf({ example: manifest({ tooling }) });
  const plugin = pluginNamed(catalog, "example");
  assert.deepEqual({ ...plugin, settings: undefined }, { name: "example", concern: "tracker", contract: "1.0", description: "An example tracker.", entry: "index.ts", settings: undefined, tooling, where: "bundled", dir: `${ROOT}/plugins/example` });
  assert.equal(catalog.plugins[0].name, "example");
  assert.deepEqual(pluginsOfConcern(catalog, "tracker").map(({ name }) => name), ["example", "fake-tracker"]);
});

test("a package with no agentOrg field is not a plugin and is skipped, and a folder with no package.json too", () => {
  const catalog = catalogOf({ tools: { name: "tools" }, empty: "{}" });
  assert.equal(pluginNamed(catalog, "tools"), undefined);
  assert.deepEqual(catalog.refusals, []);
});

test("a malformed manifest is refused by name, with the field, and is a refusal in the catalog and not an error", () => {
  const cases: [string, Record<string, unknown>, RegExp][] = [
    ["concern", { concern: "database" }, /plugin bad: agentOrg\.concern must be one of tracker, codeHost, publisher, reviewer, exposure, messaging, not "database"/],
    ["contract", { contract: "1" }, /agentOrg\.contract must be "<major>\.<minor>"/],
    ["description", { description: "" }, /agentOrg\.description must be a sentence/],
    ["setUp empty", { setUp: "" }, /agentOrg\.setUp must be a sentence saying what is set up/],
    ["setUp not text", { setUp: 7 }, /agentOrg\.setUp must be a sentence saying what is set up/],
    ["spoken not a boolean", { spoken: "yes" }, /agentOrg\.spoken must be true or false/],
    ["entry", { entry: "../elsewhere.ts" }, /agentOrg\.entry must be the entry module's path inside the package/],
    ["entry file", { entry: "missing.ts" }, /agentOrg\.entry "missing\.ts" is not a file in the package/],
    ["tooling", { tooling: { connectors: ["mcp__no_anchor"] } }, /agentOrg\.tooling\.connectors must be a list of patterns anchored at "\^mcp__"/],
    ["settings", { settings: [] }, /agentOrg\.settings must be an object/],
    ["messaging settings", { concern: "messaging", settings: { x: { key: "tickets.providers.tracker.x", file: "host.json", type: "t", explanation: "e", breaks: "b", edit: {} } } }, /agentOrg\.settings\.x\.key must be messaging\.x, not "tickets\.providers\.tracker\.x"/],
    ["messaging settings file", { concern: "messaging", settings: { x: { key: "messaging.x", file: "host.json", type: "t", explanation: "e", breaks: "b", edit: {} } } }, /agentOrg\.settings\.x\.file must be project\.json: messaging is configured there, not in "host\.json"/],
  ];
  for (const [what, over, pattern] of cases) assert.match(refusalFor({ bad: manifest(over) }, "bad"), pattern, what);
  assert.match(refusalFor({ bad: "not json" }, "bad"), /plugin bad: package\.json is not valid JSON/);
  assert.match(refusalFor({ bad: { agentOrg: "tracker" } }, "bad"), /agentOrg must be an object/);
});

test("two plugins of one name are refused by name: the one found first stays", () => {
  const catalog = catalogOf({ "fake-publisher": manifest({ concern: "publisher" }) });
  assert.equal(pluginNamed(catalog, "fake-publisher")?.where, "bundled", "the bundled package is first");
  assert.match(refusalOf(catalog, "fake-publisher") ?? "", /plugin fake-publisher is named twice, and plugin names are unique: the fake plugin is refused, and the one found first stays/);
  assert.equal(catalog.plugins.filter(({ name }) => name === "fake-publisher").length, 1);
});

test("this checkout's catalog is read once, holds no refusal, and reads a real plugins folder from disk", () => {
  assert.equal(defaultCatalog(), defaultCatalog());
  assert.deepEqual(defaultCatalog().refusals, []);
  const linear = pluginNamed(defaultCatalog(), "linear");
  assert.deepEqual([linear?.concern, linear?.where, linear?.contract, linear?.dir?.endsWith("/plugins/linear")], ["tracker", "bundled", "1.16", true], "linear is the bundled package, found on disk");
  assert.deepEqual(["local", "tailscale", "telegram"].map((name) => { const found = pluginNamed(defaultCatalog(), name); return [name, found?.concern, found?.where, found?.contract]; }),
    [["local", "exposure", "bundled", "1.1"], ["tailscale", "exposure", "bundled", "1.2"], ["telegram", "messaging", "bundled", "1.1"]], "A11-162: the exposures and the messaging provider are bundled packages too, not rows in core");
  assertReadFromDisk(temporaryDirectory("registry-"));
});

/** A plugin written to the `plugins` folder under `root` is found there, and a file beside it is not. */
function assertReadFromDisk(root: string): void {
  mkdirSync(join(root, "plugins", "disk-plugin"), { recursive: true });
  writeFileSync(join(root, "plugins", "README.md"), "not a plugin");
  writeFileSync(join(root, "plugins", "disk-plugin", "index.ts"), "export {};\n");
  writeFileSync(join(root, "plugins", "disk-plugin", "package.json"), JSON.stringify(manifest({ concern: "publisher" })));
  const catalog = buildCatalog({ root });
  assert.equal(pluginNamed(catalog, "disk-plugin")?.concern, "publisher");
  assert.deepEqual(catalog.refusals, []);
}

test("a plugins folder or a package.json that exists and cannot be read is refused by name, never taken for an absent one", () => {
  const root = temporaryDirectory("registry-unreadable-");
  writeFileSync(join(root, "plugins"), "not a folder");
  const notAFolder = buildCatalog({ root });
  assert.deepEqual(notAFolder.refusals.map(({ plugin }) => plugin), ["plugins"]);
  assert.match(notAFolder.refusals[0].why, /the plugins folder .*plugins cannot be read: /);
  rmSync(join(root, "plugins"));
  mkdirSync(join(root, "plugins", "broken", "package.json"), { recursive: true });
  const broken = buildCatalog({ root });
  assert.equal(pluginNamed(broken, "broken"), undefined);
  assert.match(broken.refusals.find(({ plugin }) => plugin === "broken")?.why ?? "", /^plugin broken: package\.json cannot be read: /);
  rmSync(join(root, "plugins"), { recursive: true });
  assert.deepEqual(buildCatalog({ root }).refusals, []);
  mkdirSync(join(root, "plugins", "empty"), { recursive: true });
  assert.deepEqual(buildCatalog({ root }).refusals, []);
});

test("a connector pattern is a tracker's when it names a server its tooling declares, and the catalog's tracker plugins are asked", () => {
  const catalog = catalogOf({ example: manifest({ tooling: { mcpServers: ["example"], connectors: [], skills: [], connectorServers: ["example", "example_app"] } }) });
  assert.equal(isTrackerConnector(catalog, "^mcp__example__(get|list)_"), true);
  assert.equal(isTrackerConnector(catalog, "^mcp__example_app__get_"), true);
  assert.equal(isTrackerConnector(catalog, "^mcp__example_other__get_"), false, "a longer server name is another server");
  assert.equal(isTrackerConnector(catalog, "^mcp__slack__send_"), false);
  assert.equal(isTrackerConnector(catalog, 7), false, "and a value that is no pattern is nobody's");
  assert.equal(doesOwnConnector({ tooling: { mcpServers: ["solo"], connectors: [], skills: [] } }, "^mcp__solo__get_"), true, "with no connectorServers a plugin's own MCP servers are the ones");
});

test("the writer a host names is the tracker plugin's, and a tracker that declares none is refused by name", () => {
  const catalog = catalogOf({ example: manifest({ contract: "1.1", tooling: { mcpServers: [], connectors: [], skills: [], writer: writing } }), bare: manifest() });
  const providers = (name: string) => resolveProviders({ tickets: { providers: { tracker: { provider: name } } } }, { ...catalog });
  assert.deepEqual(trackerWritingOf(providers("example"), catalog), writing);
  assert.throws(() => trackerWritingOf(providers("bare"), catalog), /the tracker bare declares no writer tooling \(tracker contract 1\.1\), so a new-ticket run cannot file a ticket with it/);
});

test("A11-445: the bundled plugins take the Linear key and the Telegram bot token on the page, and nothing else", () => {
  const entered = defaultCatalog().plugins.flatMap((plugin) => Object.entries(plugin.settings).filter(([, entry]) => entry.enter !== undefined).map(([name]) => `${plugin.name} ${name}`));
  assert.deepEqual(entered, ["linear key.path", "linear key.keychain", "telegram tokenFile"]);
});

test("A11-163: every secret setting of this checkout's bundled plugins declares its command", () => {
  const secrets = defaultCatalog().plugins.flatMap((plugin) => Object.entries(plugin.settings).filter(([, entry]) => entry.secret !== undefined).map(([name, entry]) => [plugin.name, name, entry.setCommand]));
  assert.ok(secrets.length >= 6, "linear, github and telegram each declare secrets");
  for (const [plugin, name, command] of secrets) assert.equal(typeof command === "string" && command !== "", true, `${plugin} ${name} declares setCommand`);
});
