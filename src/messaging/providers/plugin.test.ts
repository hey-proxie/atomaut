import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { buildCatalog } from "../../plugins/registry.ts";
import type { MessagingOn } from "../config.types.ts";
import type { ManifestOptions, SpokenCapabilities, WireInit } from "./plugin.test.types.ts";
import { isSpokenProvider, loadMessagingModule, messagingListener, messagingPluginDependencies, MessagingPluginRefusalError, messagingProvider, pluginProviders, pluginSettingsOf } from "./plugin.ts";
import { SecretFileRefusalError } from "./secret.ts";

const TOKEN = "123456789:AAFk3x9Q-test_token_value_ZZ";
const scratch = mkdtempSync(join(tmpdir(), "messaging-plugin-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

function secret(name: string, text: string, mode = 0o600): string {
  const path = join(scratch, name);
  writeFileSync(path, text);
  chmodSync(path, mode);
  return path;
}

const CONFIG: MessagingOn = { enabled: true, provider: "telegram", tokenFile: secret("token", TOKEN), chairmanFile: secret("chairman.json", JSON.stringify({ userId: 4242, chatId: 4242 })),
  announcementsFile: null, summary: null, milestones: null, liveDelivery: [], plugin: {} };

/** A fake Telegram: every method succeeds; the polling variant's poll answers nothing. */
function telegram() {
  const urls: string[] = [];
  const bodies: Record<string, unknown>[] = [];
  let id = 100;
  const fetchImpl = (async (url: string, init: WireInit) => {
    urls.push(url);
    bodies.push(JSON.parse(init.body));
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ ok: true, result: url.endsWith("getUpdates") ? [] : { message_id: id += 1 } }) };
  }) as unknown as typeof fetch;
  return { fetch: fetchImpl, urls, bodies };
}

test("the settings the plugin takes from a configuration are its files, resolved, and not the core's summary or milestones", () => {
  assert.deepEqual(pluginSettingsOf({ ...CONFIG, summary: { at: "08:00", timezone: "Europe/London" }, milestones: "/p/m.json" }), { tokenFile: CONFIG.tokenFile, chairmanFile: CONFIG.chairmanFile, announcementsFile: null });
  assert.deepEqual(pluginSettingsOf(CONFIG, { conversation: true }).conversation, true);
});

test("HEY-70: a provider's own keys reach its plugin beside the files, and a voice is built with no file at all", async () => {
  const voice: MessagingOn = { ...CONFIG, provider: "voice", tokenFile: null, chairmanFile: null, plugin: { duplex: "full" } };
  assert.deepEqual(pluginSettingsOf(voice), { duplex: "full", tokenFile: null, chairmanFile: null, announcementsFile: null });
  const provider = await messagingProvider(voice);
  assert.deepEqual([provider.id, provider.capabilities.duplex, provider.capabilities.spoken, provider.identity?.from], ["voice", "full", true, "voice:room"]);
  await assert.rejects(messagingProvider({ ...voice, plugin: { duplex: "both" } }), /voice: messaging\.duplex must be "half" or "full"/);
});

test("a provider name is looked up in the registry: a bundled messaging plugin loads, and anything else is refused by name", async () => {
  const { plugin, module } = await loadMessagingModule("telegram");
  assert.deepEqual([plugin.name, plugin.where, typeof module.create, typeof module.pair], ["telegram", "bundled", "function", "function"]);
  for (const name of ["fake-messaging", "linear", "carrier-pigeon"]) {
    await assert.rejects(loadMessagingModule(name), (error: unknown) => error instanceof MessagingPluginRefusalError && error.message.startsWith(`messaging.provider "${name}" is not a messaging plugin this checkout runs`), name);
  }
});

test("a plugin whose module the loader refuses is refused by name, with the loader's words", async () => {
  await assert.rejects(loadMessagingModule("telegram", { importModule: async () => ({ create: () => ({}) }) }), /the messaging plugin telegram was refused: plugin telegram: index\.ts must export create, doctorChecks and onboardSteps/);
  const unread = buildCatalog({ files: { directories: (path) => (path.endsWith("/plugins") ? ["telegram"] : []),
    text: (path) => (path.endsWith("/telegram/package.json") ? JSON.stringify({ agentOrg: { concern: "messaging", contract: "2.0", description: "A messaging.", entry: "index.ts" } }) : null), isFile: () => true } });
  await assert.rejects(loadMessagingModule("telegram", { catalog: unread }), /the messaging plugin telegram was refused: plugin telegram implements messaging contract 2\.0; this atomaut reads messaging 1\.x/);
});

test("messagingProvider builds the provider the plugin gives, reading the token and the chairman's chat id then, and sends through the caller's fetch", async () => {
  const wire = telegram();
  const provider = await messagingProvider(CONFIG, { fetch: wire.fetch, log: () => undefined });
  assert.equal(provider.id, "telegram");
  const sent = await provider.send({ text: "hello" });
  assert.equal(sent.audience, "ask");
  assert.equal(wire.urls[0], `https://api.telegram.org/bot${TOKEN}/sendMessage`);
  assert.equal(wire.bodies[0].chat_id, 4242);
  assert.equal(provider.listen, undefined, "a sender does not listen");
});

test("the listener's provider is the one that listens, and a listener never reads the announcements channel", async () => {
  const bad = { ...CONFIG, announcementsFile: secret("announcements", "notachatid") };
  await assert.rejects(messagingProvider(bad, { fetch: telegram().fetch }), (error: unknown) => error instanceof SecretFileRefusalError && /holds no chat id/.test(error.message), "the sender reads it, as it always did");
  const listening = await messagingListener(bad, { fetch: telegram().fetch });
  assert.equal(listening.capabilities.conversation, true);
  assert.equal(typeof listening.listen, "function");
});

test("a token file others can read is refused by the core's own reader, so every caller's handling of that refusal is unchanged", async () => {
  const loose = { ...CONFIG, tokenFile: secret("loose", TOKEN, 0o644) };
  await assert.rejects(messagingProvider(loose, { fetch: telegram().fetch }), (error: unknown) => error instanceof SecretFileRefusalError && error.message.includes("mode 0644") && !error.message.includes(TOKEN));
});

test("pluginProviders keys a factory by each known provider, which builds through its plugin", async () => {
  const providers = pluginProviders();
  assert.deepEqual(Object.keys(providers), ["telegram", "voice"]);
  const provider = await providers.telegram(CONFIG, { fetch: telegram().fetch });
  assert.equal(provider.id, "telegram");
});

test("the deps a messaging plugin runs with carry the caller's fetch, clock and log, and the secret helpers", async () => {
  const lines: string[] = [];
  const slept: number[] = [];
  const dependencies = messagingPluginDependencies({ log: (line) => { lines.push(line); }, sleep: async (ms) => { slept.push(ms); }, fetch: telegram().fetch });
  dependencies.log("a line");
  await dependencies.messaging.sleep?.(5);
  assert.deepEqual([lines, slept], [["a line"], [5]]);
  assert.deepEqual(Object.keys(dependencies.messaging).toSorted((a, b) => (a < b ? -1 : Number(a > b))), ["readAnnouncementsChatId", "readChairman", "readSecretFile", "redactingFetch", "secretFileProblem", "sleep"]);
});

test("a command that speaks only to the chairman's chat builds its provider without reading the announcements channel, as chairman:reply never did", async () => {
  const bad = { ...CONFIG, announcementsFile: secret("announcements-bad", "notachatid") };
  await assert.rejects(pluginProviders().telegram(bad, { fetch: telegram().fetch }), SecretFileRefusalError, "the default reads it");
  const provider = await pluginProviders({ announcements: false }).telegram(bad, { fetch: telegram().fetch });
  assert.equal(provider.id, "telegram");
});

/**
 * A module whose provider declares the given capabilities.
 * @param capabilities what the provider declares
 */
const moduleDeclaring = (capabilities: SpokenCapabilities) => async () => ({ create: () => ({ capabilities }), doctorChecks: () => [], onboardSteps: [] });

/** A catalog with one telegram messaging plugin, whose manifest declares `spoken` when given. */
const catalogOf = ({ spoken }: ManifestOptions = {}) => buildCatalog({ files: { directories: (path) => (path.endsWith("/plugins") ? ["telegram"] : []),
  text: (path) => (path.endsWith("/telegram/package.json") ? JSON.stringify({ agentOrg: { concern: "messaging", contract: "1.2", description: "A voice.", entry: "index.ts", spoken } }) : null), isFile: () => true } });

test("HEY-68: a spoken provider is built only by a plugin whose manifest says it is spoken, and the manifest is read without building", async () => {
  for (const build of [messagingProvider, messagingListener]) {
    await assert.rejects(build(CONFIG, { catalog: catalogOf(), importModule: moduleDeclaring({ spoken: true }) }), /its provider is spoken and its manifest does not say "agentOrg.spoken": true/);
  }
  for (const build of [messagingProvider, messagingListener]) {
    const provided = await build(CONFIG, { catalog: catalogOf({ spoken: true }), importModule: moduleDeclaring({ spoken: true }) });
    assert.equal(provided.capabilities.spoken, true);
  }
  assert.deepEqual([isSpokenProvider("telegram", catalogOf({ spoken: true })), isSpokenProvider("telegram", catalogOf()), isSpokenProvider("telegram"), isSpokenProvider("carrier-pigeon")], [true, false, false, false]);
});

test("HEY-600: the plugin keeps its files in the declared state directory, in the given host file's when one is given, and in the default with none", () => {
  const home = mkdtempSync(join(scratch, "home-"));
  const host = secret("declared-host.json", JSON.stringify({ stateDir: "/srv/state" }));
  const given = secret("given-host.json", JSON.stringify({ stateDir: "/srv/given" }));
  const environment = { ATOMAUT_HOST: host };
  assert.equal(messagingPluginDependencies({ env: environment, home }).stateDir, "/srv/state");
  assert.equal(messagingPluginDependencies({ env: environment, home, hostPath: given }).stateDir, "/srv/given");
  assert.equal(messagingPluginDependencies({ env: {}, home }).stateDir, join(home, ".local", "state", "atomaut"));
});
