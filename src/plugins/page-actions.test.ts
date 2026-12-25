// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a scratch host file and a stand-in for the outgoing plugin: no plugin module is imported and no program runs
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { baseOf } from "../ticket-mode/settings-view/settings-edit.ts";
import type { PluginCliDependencies } from "./cli.types.ts";
import { actionRequestOf, runAction } from "./page-actions.ts";
import { defaultCatalog } from "./registry.ts";
import type { ActionRequestOptions, OpenedMessagingOptions } from "./page-actions.types.ts";

const BLOCKS = { tracker: { provider: "linear", enabled: true }, codeHost: { provider: "github", enabled: true }, exposure: { provider: "tailscale", port: 5000 } };
const STALE = "the file changed since you looked: read it again";

/**
 * A scratch host file with `blocks`, the deps that act on it, and the `base` the page would send for it now.
 * @param providers the providers the host file's tickets hold
 */
async function opened(providers: Record<string, unknown> = BLOCKS) {
  const directory = temporaryDirectory("page-actions-");
  const hostPath = join(directory, "host.json");
  writeFileSync(hostPath, `${JSON.stringify({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: directory, tickets: { providers } }, null, 2)}\n`);
  const released: string[] = [];
  const dependencies: PluginCliDependencies = { hostPath, catalog: defaultCatalog(), log: () => undefined, error: () => undefined,
    outgoing: async (plugin) => ({ machineName: null, release: () => { released.push(plugin.name); return { ok: true, detail: "" }; } }) };
  return { deps: dependencies, hostPath, released, base: await baseOf({ hostPath }, "host.json"), providers: () => JSON.parse(readFileSync(hostPath, "utf8")).tickets.providers };
}
const request = (action: "install" | "enable" | "disable" | "uninstall", name: string, { base, confirmed = false }: ActionRequestOptions) => actionRequestOf({ action, name, base, confirmed });

test("A11-201: a change answers the file the save kept, which holds the file as it was", async () => {
  const { deps, hostPath, base } = await opened();
  const before = readFileSync(hostPath, "utf8");
  const done = await runAction(request("disable", "tailscale", { base }), deps);
  assert.equal(done.changed, true);
  assert.equal(done.backup, `${hostPath}.bak`);
  assert.equal(readFileSync(done.backup!, "utf8"), before);
});

test("A11-201: a request that changes nothing answers no backup, and writes nothing", async () => {
  const { deps, hostPath, base } = await opened();
  const done = await runAction(request("enable", "tailscale", { base }), deps);
  assert.deepEqual([done.changed, done.backup, done.inForce], [false, null, []]);
  assert.equal(existsSync(`${hostPath}.bak`), false);
});

test("A11-201: a base that is not the file's now is refused with the conflict sentence, and nothing is written or released", async () => {
  const { deps, hostPath, base, released } = await opened();
  const before = readFileSync(hostPath, "utf8");
  writeFileSync(hostPath, before.replace("5000", "5001"));
  await assert.rejects(runAction(request("disable", "tailscale", { base }), deps), { message: STALE });
  assert.equal(readFileSync(hostPath, "utf8"), before.replace("5000", "5001"));
  assert.equal(existsSync(`${hostPath}.bak`), false);
  assert.deepEqual(released, []);
});

test("A11-201: an uninstall that is not confirmed is refused and writes nothing, and confirmed it removes the block", async () => {
  const { deps, providers, base, released } = await opened();
  await assert.rejects(runAction(request("uninstall", "tailscale", { base }), deps), { message: "uninstall tailscale needs the person's confirmation first: ask again with it" });
  assert.deepEqual(providers().exposure, BLOCKS.exposure);
  assert.deepEqual(released, []);
  const done = await runAction(request("uninstall", "tailscale", { base, confirmed: true }), deps);
  assert.equal(done.changed, true);
  assert.equal(providers().exposure, undefined);
});

test("A11-201: an install that replaces another plugin is refused unconfirmed, and confirmed it switches the concern's plugin", async () => {
  const { deps, providers, base } = await opened();
  await assert.rejects(runAction(request("install", "local", { base }), deps), { message: "install local needs the person's confirmation first: ask again with it" });
  assert.equal(providers().exposure.provider, "tailscale");
  const done = await runAction(request("install", "local", { base, confirmed: true }), deps);
  assert.equal(done.changed, true);
  assert.equal(providers().exposure.provider, "local");
});

test("A11-201: an install that replaces nothing, and an enable and a disable, need no confirmation", async () => {
  const { deps, providers, base } = await opened();
  const off = await runAction(request("disable", "tailscale", { base }), deps);
  assert.equal(off.changed, true);
  assert.equal(providers().exposure.enabled, false);
  const fresh = await opened({ tracker: BLOCKS.tracker, codeHost: BLOCKS.codeHost });
  const done = await runAction(request("install", "tailscale", { base: fresh.base }), fresh.deps);
  assert.equal(done.changed, true);
  assert.equal(fresh.providers().exposure.provider, "tailscale");
});

const TOKEN = "~/.config/agent-org/telegram-token";
const CHAIRMAN = "~/.config/agent-org/telegram-chairman.json";
const CORE = { summary: { at: "08:00" }, milestones: "docs/milestones.json", liveDelivery: ["liaison"] };
const VOICE = { provider: "voice", enabled: true, ...CORE };
/** The two kinds of host, with core's own settings each holds: a ticket-only host has no project, so no milestones file. */
const HOSTS = [{ where: "a host with a project", ticketOnly: false, core: CORE }, { where: "a ticket-only host", ticketOnly: true, core: { summary: CORE.summary, liveDelivery: CORE.liveDelivery } }];
type Host = (typeof HOSTS)[number];
const voiceOn = ({ core }: Host, over: Record<string, unknown> = {}) => ({ provider: "voice", enabled: true, ...core, ...over });
const PROJECT = (messaging?: Record<string, unknown>) => `${JSON.stringify({ schema: 1, tracker: [{ key: "", repo: "a11ign/agent-org", board: { owner: "a11ign", number: 1 } }], code: [{ key: "", repo: "a11ign/agent-org" }], ...(messaging === undefined ? {} : { messaging }) }, null, 2)}\n`;

const install = (base: string, settings?: unknown) => actionRequestOf({ action: "install", name: "telegram", base, confirmed: true, ...(settings === undefined ? {} : { settings }) });

const INSTALL_CASES = [
  ["over voice writes both files and core's own settings and drops voice's, and the reader accepts it", installsOverVoice],
  ["over disabled voice enables telegram with both files", installsOverDisabledVoice],
  ["with no messaging plugin writes the block with both files", installsOverNothing],
  ["with a path outside ~/.config/agent-org/ is refused by the reader, and the file is as it was", refusesPathOutside],
] as const;
for (const host of HOSTS) for (const [what, run] of INSTALL_CASES) test(`HEY-239: a confirmed install of telegram ${what}, on ${host.where}`, () => assert.doesNotReject(run(host)));

async function installsOverVoice(host: Host): Promise<void> {
  const { deps, messagingNow, base } = await openedMessaging(voiceOn(host), host);
  const done = await runAction(install(await base(), { tokenFile: ` ${TOKEN} `, chairmanFile: CHAIRMAN }), deps);
  assert.equal(done.changed, true);
  assert.deepEqual(messagingNow(), { provider: "telegram", enabled: true, ...host.core, tokenFile: TOKEN, chairmanFile: CHAIRMAN });
}

async function installsOverDisabledVoice(host: Host): Promise<void> {
  const { deps, messagingNow, base } = await openedMessaging(voiceOn(host, { enabled: false }), host);
  await runAction(install(await base(), { tokenFile: TOKEN, chairmanFile: CHAIRMAN }), deps);
  assert.deepEqual(messagingNow(), { provider: "telegram", enabled: true, ...host.core, tokenFile: TOKEN, chairmanFile: CHAIRMAN });
}

async function installsOverNothing(host: Host): Promise<void> {
  const { deps, messagingNow, base } = await openedMessaging(undefined, host);
  await runAction(install(await base(), { tokenFile: TOKEN, chairmanFile: CHAIRMAN }), deps);
  assert.deepEqual(messagingNow(), { provider: "telegram", enabled: true, tokenFile: TOKEN, chairmanFile: CHAIRMAN });
}

async function refusesPathOutside(host: Host): Promise<void> {
  const { deps, text, released, base } = await openedMessaging(voiceOn(host), host);
  const before = text();
  const shadowInstall = install(await base(), { tokenFile: "/etc/shadow", chairmanFile: CHAIRMAN });
  await assert.rejects(runAction(shadowInstall, deps), /messaging\.tokenFile: .*is not a file under ~\/\.config\/agent-org\//);
  assert.equal(text(), before);
  assert.deepEqual(released, []);
}

test("HEY-239: a given setting wins over a kept one of the same name, and each key is written once", async () => {
  const { deps, messagingNow, base } = await openedMessaging({ ...VOICE, tokenFile: "~/.config/agent-org/old" });
  await runAction(install(await base(), { tokenFile: TOKEN, chairmanFile: CHAIRMAN }), deps);
  assert.equal(messagingNow().tokenFile, TOKEN);
});

test("HEY-239: an install that leaves out a file the manifest asks for, or sends it blank, is refused naming every one, and nothing is written or released", async () => {
  const { deps, text, released, base } = await openedMessaging(VOICE);
  const before = text();
  const current = await base();
  await assert.rejects(runAction(install(current), deps), { message: "installing telegram needs tokenFile, chairmanFile: give each before it is installed" });
  await assert.rejects(runAction(install(current, { tokenFile: TOKEN }), deps), { message: "installing telegram needs chairmanFile: give it before it is installed" });
  const blankInstall = install(current, { tokenFile: " ".repeat(3), chairmanFile: CHAIRMAN });
  await assert.rejects(runAction(blankInstall, deps), { message: "installing telegram needs tokenFile: give it before it is installed" });
  assert.equal(text(), before);
  assert.deepEqual(released, []);
});

test("HEY-239: a setting the plugin does not ask at install, settings that are not a map of text, and settings with another action are refused, and nothing is written or released", async () => {
  const { deps, text, released, base } = await openedMessaging(VOICE);
  const before = text();
  const current = await base();
  await assert.rejects(runAction(install(current, { tokenFile: TOKEN, chairmanFile: CHAIRMAN, announcementsFile: "~/.config/agent-org/a" }), deps), { message: "announcementsFile is not asked at install by telegram: it asks for tokenFile, chairmanFile" });
  assert.throws(() => install(current, { tokenFile: 1 }), { message: "settings must be a map of setting name to text" });
  assert.throws(() => install(current, ["tokenFile"]), { message: "settings must be a map of setting name to text" });
  assert.throws(() => install(current, null), { message: "settings must be a map of setting name to text" });
  await assert.rejects(runAction(actionRequestOf({ action: "enable", name: "telegram", base: current, settings: { tokenFile: TOKEN } }), deps), { message: "settings are given only with install, not enable" });
  assert.equal(text(), before);
  assert.deepEqual(released, []);
});

test("HEY-239: settings sent to a plugin that asks for none are refused", async () => {
  const { deps, base } = await opened();
  await assert.rejects(runAction(actionRequestOf({ action: "install", name: "local", base, confirmed: true, settings: { port: "1" } }), deps), { message: "port is not asked at install by local: local asks for none" });
});

/** A host with a project that holds `messaging` (or, with `ticketOnly`, a host file whose `tickets.messaging` holds it), and the deps and the `base` of the file a messaging change is checked against. */
async function openedMessaging(messaging: Record<string, unknown> | undefined, { ticketOnly = false }: OpenedMessagingOptions = {}) {
  const directory = temporaryDirectory("page-actions-messaging-");
  const hostPath = join(directory, "host.json");
  const projectPath = join(directory, "project.json");
  const host = { clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: directory, tickets: { providers: BLOCKS, ...(ticketOnly && messaging !== undefined ? { messaging } : {}) } };
  writeFileSync(hostPath, `${JSON.stringify(host, null, 2)}\n`);
  if (!ticketOnly) writeFileSync(projectPath, PROJECT(messaging));
  const released: string[] = [];
  const dependencies: PluginCliDependencies = { hostPath, catalog: defaultCatalog(), log: () => undefined, error: () => undefined, ...(ticketOnly ? {} : { projectPath }),
    outgoing: async (plugin) => ({ machineName: null, release: () => { released.push(plugin.name); return { ok: true, detail: "" }; } }) };
  const file = ticketOnly ? "host.json" : "project.json";
  const messagingNow = () => (ticketOnly ? JSON.parse(readFileSync(hostPath, "utf8")).tickets.messaging : JSON.parse(readFileSync(projectPath, "utf8")).messaging);
  const text = () => readFileSync(ticketOnly ? hostPath : projectPath, "utf8");
  return { deps: dependencies, released, messagingNow, text, base: () => baseOf(ticketOnly ? { hostPath } : { hostPath, projectPath }, file) };
}
