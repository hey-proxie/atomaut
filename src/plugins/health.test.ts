// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure: a host object, the real catalog and the loader's result as data
import { test } from "node:test";
import type { EnabledBlock } from "./health.types.ts";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { resolveProviders } from "../ticket-mode/providers/providers.ts";
import { fillCommand, pluginHealth, sectionHeader, sectionPlugins } from "./health.ts";
import type { PluginHealth } from "./health.types.ts";
import type { LoadResult } from "./loader.types.ts";
import type { PluginCheck } from "./manifest.types.ts";
import type { CatalogPlugin } from "./manifest.types.ts";
import { buildCatalog, defaultCatalog } from "./registry.ts";
import { HOST_MESSAGING } from "./view.ts";
import type { MessagingState } from "./view.types.ts";

const NO_LOAD: Pick<LoadResult, "loaded" | "unbuilt" | "refusals"> = { loaded: [], unbuilt: [], refusals: [] };
const NO_MESSAGING: MessagingState = { provider: null, why: "project.json has no messaging key, so messaging is off" };
const VERSION = "v9.9.9";

/** What a fresh machine's onboard writes: explicit tracker and code host blocks. */
const FRESH = { tickets: { providers: { tracker: { provider: "linear", enabled: true }, codeHost: { provider: "github", enabled: true } } } };

const offeredWith = (block: EnabledBlock) => {
  const publish = { provider: "slack", run: "post {prs} into {dir}", ...block };
  return pluginOf(healthOf({ tickets: { providers: { ...FRESH.tickets.providers, publish } } }), "slack").controls.offered;
};

const field = (host: unknown, platform: string, setting: string) => pluginOf(healthOf(host, { platform }), "linear").secrets.find((secret) => secret.setting === setting)?.field;

function healthOf(host: unknown, over: Partial<Parameters<typeof pluginHealth>[0]> = {}): PluginHealth {
  const catalog = over.catalog ?? defaultCatalog();
  return pluginHealth({ catalog, providers: resolveProviders(host, catalog), messaging: NO_MESSAGING, load: NO_LOAD, checks: {}, messagingFailure: null, version: VERSION, ...over });
}

const concernOf = (health: PluginHealth, concern: string) => health.concerns.find((entry) => entry.concern === concern)!;
const pluginOf = (health: PluginHealth, name: string) => health.concerns.flatMap((entry) => entry.plugins).find((entry) => entry.name === name)!;


test("A11-163: the health lists every concern in the order tracker, code host, publisher, reviewer, exposure, messaging, and never a fake", () => {
  const health = healthOf(FRESH);
  assert.deepEqual(health.concerns.map(({ concern }) => concern), ["tracker", "codeHost", "publisher", "reviewer", "exposure", "messaging"]);
  assert.deepEqual(health.concerns.map(({ label }) => label), ["tracker", "code host", "publisher", "reviewer", "exposure", "messaging"]);
  assert.deepEqual(health.concerns.flatMap(({ plugins }) => plugins.map(({ name }) => name)), ["github-issues", "linear", "github", "slack", "atomic", "local", "tailscale", "telegram", "voice"]);
  assert.equal(health.concerns.flatMap(({ plugins }) => plugins).some(({ name }) => name.startsWith("fake-")), false);
});

test("A11-163: a row shows the name, agent-org's own version, the contract version and the state, and where its code lives", () => {
  const health = healthOf(FRESH);
  const linear = pluginOf(health, "linear");
  assert.deepEqual([linear.name, linear.version, linear.contract, linear.state, linear.where], ["linear", VERSION, "1.16", "enabled", "plugins/linear"]);
  assert.deepEqual([pluginOf(health, "github").state, pluginOf(health, "github").version], ["enabled", VERSION], "the bundled package.json's 0.0.0 is not shown");
  assert.equal(pluginOf(health, "slack").where, "plugins/slack", "the publisher is a bundled package");
  assert.equal(pluginOf(health, "atomic").where, "plugins/atomic-reviewer", "the reviewer's folder is not its name: it is `atomic`, which live host files name");
  assert.equal(pluginOf(health, "slack").state, "not installed");
});

test("A11-163: enabled, disabled and not installed are told apart by the block that names the plugin", () => {
  const host = { tickets: { providers: { ...FRESH.tickets.providers, exposure: { provider: "tailscale", enabled: false }, reviewer: { provider: "atomic" } } } };
  const health = healthOf(host);
  assert.deepEqual(["tailscale", "local", "atomic", "linear"].map((name) => pluginOf(health, name).state), ["disabled", "not installed", "enabled", "enabled"]);
  assert.deepEqual([pluginOf(health, "tailscale").installed, pluginOf(health, "local").installed], [true, false]);
  assert.equal(concernOf(health, "exposure").enabled, null, "a disabled exposure runs no plugin");
  assert.equal(concernOf(health, "reviewer").enabled, "atomic");
});

test("A11-163: a concern a host file leaves to its default runs the default, which is enabled but not installed until a block names it", () => {
  const health = healthOf({});
  const linear = pluginOf(health, "linear");
  assert.deepEqual([linear.state, linear.installed, linear.enabled], ["enabled", false, true]);
  assert.equal(concernOf(health, "tracker").enabled, "linear");
});

test("A11-163: a required concern with no plugin running says the board cannot run, with the command; an optional one says None and how to add one", () => {
  const catalog = defaultCatalog();
  const providers = resolveProviders(FRESH, catalog);
  const off = { ...providers, blocks: { ...providers.blocks, tracker: { ...providers.blocks.tracker, enabled: false } } };
  const health = pluginHealth({ catalog, providers: off, messaging: NO_MESSAGING, load: NO_LOAD, messagingFailure: null, checks: {}, version: VERSION });
  assert.deepEqual(concernOf(health, "tracker").empty, { text: "No tracker enabled: the board cannot run", commands: ["atomaut plugin enable linear", "atomaut plugin install github-issues --replace"] });
  assert.equal(concernOf(health, "codeHost").empty, null);
  const none = concernOf(healthOf(FRESH), "publisher").empty;
  assert.deepEqual(none, { text: "None", commands: ["atomaut plugin install slack --set 'run=<your instruction, naming {prs} and {dir}>' --confirm"] });
  assert.deepEqual(concernOf(healthOf(FRESH), "messaging").empty, { text: "None", commands: [`atomaut plugin install telegram --set 'tokenFile=~/.config/agent-org/telegram-token' --set 'chairmanFile=~/.config/agent-org/telegram-chairman.json'`, "atomaut plugin install voice"] });
  const empty = healthOf({ tickets: { providers: { ...FRESH.tickets.providers, publish: { provider: "slack", enabled: false, run: "post {prs} into {dir}" } } } });
  assert.deepEqual(concernOf(empty, "publisher").empty, { text: "None", commands: ["atomaut plugin enable slack"] }, "a disabled plugin is enabled, not installed again");
});

test("A11-163: disabling the only tracker or code host is offered disabled, with the reason by name; an optional plugin may be disabled", () => {
  const health = healthOf({ tickets: { providers: { ...FRESH.tickets.providers, exposure: { provider: "tailscale" } } } });
  const linear = pluginOf(health, "linear");
  assert.deepEqual(linear.controls.offered, ["disable", "uninstall", "configure"]);
  assert.equal(linear.controls.refused.disable, "linear is the only tracker, and exactly one tracker must be enabled: it cannot be disabled");
  assert.match(linear.controls.refused.uninstall ?? "", /linear is the only tracker.*cannot be uninstalled/);
  assert.equal(pluginOf(health, "github").controls.refused.disable, "github is the only code host, and exactly one code host must be enabled: it cannot be disabled");
  const tailscale = pluginOf(health, "tailscale");
  assert.deepEqual(tailscale.controls.offered, ["disable", "uninstall", "configure"]);
  assert.deepEqual(tailscale.controls.refused, {}, "nothing refuses an optional plugin");
});

test("A11-163: a disabled plugin is offered Enable, and Uninstall asks to be confirmed", () => {
  const health = healthOf({ tickets: { providers: { ...FRESH.tickets.providers, exposure: { provider: "tailscale", enabled: false } } } });
  const tailscale = pluginOf(health, "tailscale");
  assert.deepEqual(tailscale.controls.offered, ["enable", "uninstall", "configure"]);
  assert.match(tailscale.controls.confirm.uninstall ?? "", /^Uninstall tailscale\? Its block is removed, with its settings, so the exposure takes its default\.$/);
});

test("A11-163: Install is offered on a bundled plugin that is not installed, and one that replaces another asks to be confirmed, naming the plugin and the settings dropped", () => {
  const free = healthOf(FRESH);
  assert.deepEqual(pluginOf(free, "local").controls.offered, ["install", "configure"], "the default exposure, in force but named by no block: Install writes the block");
  assert.equal(pluginOf(free, "local").controls.confirm.install, undefined, "a default replaced drops nothing");
  const host = { tickets: { providers: { ...FRESH.tickets.providers, exposure: { provider: "tailscale", port: 5000, tailnetPorts: { ui: 8443 } } } } };
  const replacing = pluginOf(healthOf(host), "local");
  assert.deepEqual(replacing.controls.offered, ["install"]);
  assert.match(replacing.controls.confirm.install ?? "", /^Install local\? It replaces tailscale as the exposure: its settings tailnetPorts are dropped, since local does not declare them\.$/);
});

test("A11-445: a plugin whose every secret is a command offers no Install button, but the install command and the command for each secret", () => {
  const base = defaultCatalog();
  const telegramOf = base.plugins.find(({ name }) => name === "telegram")!;
  const commandOnly: CatalogPlugin = { ...telegramOf, settings: Object.fromEntries(Object.entries(telegramOf.settings).map(([name, entry]) => [name, { ...entry, enter: undefined, atInstall: undefined }])) };
  const health = healthOf(FRESH, { catalog: { ...base, plugins: base.plugins.map((plugin) => (plugin.name === "telegram" ? commandOnly : plugin)) } });
  const telegram = pluginOf(health, "telegram");
  assert.equal(telegram.controls.offered.includes("install"), false);
  assert.equal(telegram.installCommand, "atomaut plugin install telegram");
  assert.deepEqual(telegram.secrets.map(({ setting }) => setting), ["tokenFile", "chairmanFile", "announcementsFile"]);
  assert.match(telegram.secrets[0].command, /telegram-token/);
  assert.equal(telegram.secrets[1].command, "atomaut messaging:pair");
});

test("A11-445: a plugin whose every secret the page takes offers Install; one with a secret set only on the host does not, though its token is still a field", () => {
  const linear = pluginOf(healthOf({ tickets: { providers: { codeHost: { provider: "github" } } } }, { platform: "linux" }), "linear");
  assert.deepEqual(linear.controls.offered, ["install", "configure"], "key.path is a field, and key.keychain is its alternative off a Mac");
  const telegram = pluginOf(healthOf(FRESH, { platform: "linux" }), "telegram");
  assert.equal(telegram.controls.offered.includes("install"), true, "the page asks for telegram's two files when it installs it (HEY-239)");
  assert.deepEqual(telegram.secrets.map(({ setting, field }) => [setting, field]), [
    ["tokenFile", { place: "the file ~/.config/agent-org/telegram-token", sets: "messaging.tokenFile" }],
    ["chairmanFile", null],
    ["announcementsFile", null],
  ], "the pairing file and the announcements chat id stay commands");
});

test("HEY-239: GitHub Issues, whose token has no field and is not asked at install, still offers no Install, and asks for nothing", () => {
  const issues = pluginOf(healthOf(FRESH, { platform: "linux" }), "github-issues");
  assert.equal(issues.controls.offered.includes("install"), false);
  assert.deepEqual(issues.installSettings, []);
});

test("HEY-239: telegram offers Install with both files asked, with voice enabled, with voice disabled, and with no messaging plugin, on linux and darwin", () => {
  const asked = [
    { setting: "tokenFile", suggested: "~/.config/agent-org/telegram-token", explanation: defaultCatalog().plugins.find(({ name }) => name === "telegram")!.settings.tokenFile.explanation },
    { setting: "chairmanFile", suggested: "~/.config/agent-org/telegram-chairman.json", explanation: defaultCatalog().plugins.find(({ name }) => name === "telegram")!.settings.chairmanFile.explanation },
  ];
  const states: MessagingState[] = [NO_MESSAGING, { provider: "voice", enabled: true, settings: {} }, { provider: "voice", enabled: false, settings: {} }];
  const assertAsked = (platform: string, messaging: MessagingState) => {
    const telegram = pluginOf(healthOf(FRESH, { platform, messaging }), "telegram");
    assert.deepEqual([telegram.controls.offered.includes("install"), telegram.controls.refused.install, telegram.installSettings], [true, undefined, asked], `${platform}, ${JSON.stringify(messaging)}`);
  };
  for (const platform of ["linux", "darwin"]) for (const messaging of states) assertAsked(platform, messaging);
  assert.deepEqual(pluginOf(healthOf(FRESH), "voice").installSettings, [], "a plugin that asks for nothing");
});

test("HEY-308: slack that is not installed offers no Install, since only the person can write its run, and keeps its install command", () => {
  const slack = pluginOf(healthOf(FRESH), "slack");
  assert.deepEqual(slack.controls.offered, []);
  assert.deepEqual(slack.installSettings, []);
  assert.equal(slack.installCommand, "atomaut plugin install slack --set 'run=<your instruction, naming {prs} and {dir}>' --confirm");
});

test("HEY-308: a plugin that offers Install stops offering it once a setting of its manifest declares a placeholder", () => {
  const base = defaultCatalog();
  const telegramOf = base.plugins.find(({ name }) => name === "telegram")!;
  const withPlaceholder: CatalogPlugin = { ...telegramOf, settings: { ...telegramOf.settings, announcementsFile: { ...telegramOf.settings.announcementsFile, placeholder: "<your file>" } } };
  const offered = (catalog = base) => pluginOf(healthOf(FRESH, { catalog }), "telegram").controls.offered;
  assert.equal(offered().includes("install"), true);
  assert.equal(offered({ ...base, plugins: base.plugins.map((plugin) => (plugin.name === "telegram" ? withPlaceholder : plugin)) }).includes("install"), false);
});

test("HEY-308: slack run by the old tickets.publish key offers no Install, and still says how to move the key", () => {
  const slack = pluginOf(healthOf({ tickets: { ...FRESH.tickets, publish: { run: "post {prs} into {dir}" } } }), "slack");
  assert.deepEqual(slack.controls.offered, ["configure"]);
  assert.match(slack.controls.refused.install ?? "", /run `atomaut doctor --fix`/);
  assert.deepEqual(pluginOf(healthOf(FRESH), "slack").controls.refused, {}, "no sentence where no old key is read");
});

test("HEY-308: an installed slack keeps its controls, enabled and disabled", () => {
  assert.deepEqual(offeredWith({ enabled: true }), ["disable", "uninstall", "configure"]);
  assert.deepEqual(offeredWith({ enabled: false }), ["enable", "uninstall", "configure"]);
});

test("A11-445: a Keychain secret is a field only on a Mac, and a setting whose sibling holds the plugin's source is no field", () => {
  assert.equal(field(FRESH, "linux", "key.keychain"), null, "Linux has no Keychain");
  assert.deepEqual(field(FRESH, "darwin", "key.keychain"), { place: "the Keychain service agent-org-linear", sets: "tickets.providers.tracker.key" });
  assert.deepEqual(field(FRESH, "linux", "key.path"), { place: "the file ~/.config/agent-org/linear.key", sets: "tickets.providers.tracker.key" });
  const onFile = { tickets: { providers: { tracker: { provider: "linear", key: { path: "/home/me/.agent-org/linear.key" } }, codeHost: { provider: "github" } } } };
  assert.deepEqual(field(onFile, "darwin", "key.path"), { place: "the file /home/me/.agent-org/linear.key", sets: null }, "a held place is written as it is, and no key is set");
  assert.equal(field(onFile, "darwin", "key.keychain"), null, "linear reads key.path, so its Keychain service is not offered");
});

test("A11-163: a secret's command is filled from the setting's value, and from the plugin's default when the file holds none", () => {
  assert.equal(fillCommand("security add-generic-password -a \"$USER\" -s {value|agent-org-linear} -w", undefined), "security add-generic-password -a \"$USER\" -s agent-org-linear -w");
  assert.equal(fillCommand("security add-generic-password -s {value|agent-org-linear} -w", "my-service"), "security add-generic-password -s my-service -w");
  assert.equal(fillCommand("cp key {value}", undefined), "cp key <value>", "no value and no fallback names the blank");
  const named = healthOf({ tickets: { providers: { tracker: { provider: "linear", key: { keychain: "work-linear" } }, codeHost: { provider: "github" } } } });
  const commands = Object.fromEntries(pluginOf(named, "linear").secrets.map(({ setting, command }) => [setting, command]));
  assert.equal(commands["key.keychain"], "security add-generic-password -a \"$USER\" -s work-linear -w");
  assert.match(commands["key.path"], /linear\.key/, "the other source keeps its fallback");
  const bare = pluginOf(healthOf(FRESH), "linear");
  assert.equal(bare.secrets.find(({ setting }) => setting === "key.keychain")?.command, "security add-generic-password -a \"$USER\" -s agent-org-linear -w");
});

test("A11-163: no secret is in an entry: the commands carry the setting's place and never what a key file holds", () => {
  const host = { tickets: { providers: { tracker: { provider: "linear", key: { path: "/home/me/.config/agent-org/linear.key" } }, codeHost: { provider: "github" } } } };
  const text = JSON.stringify(healthOf(host));
  assert.match(text, /linear\.key/);
  assert.doesNotMatch(text, /lin_api_/);
});

test("A11-163: a plugin the loader refused is failed, with doctor's reason and fix, and the other plugins are not", () => {
  const load = { ...NO_LOAD, refusals: [{ plugin: "tailscale", concern: "exposure" as const, why: "plugin tailscale: index.ts must export create, doctorChecks and onboardSteps" }] };
  const health = healthOf({ tickets: { providers: { ...FRESH.tickets.providers, exposure: { provider: "tailscale" } } } }, { load });
  const tailscale = pluginOf(health, "tailscale");
  assert.deepEqual([tailscale.state, tailscale.failure], ["failed", { why: "plugin tailscale: index.ts must export create, doctorChecks and onboardSteps", fix: "update atomaut, or the plugin" }]);
  assert.deepEqual(["linear", "github"].map((name) => pluginOf(health, name).state), ["enabled", "enabled"]);
  assert.deepEqual(tailscale.controls.offered, ["disable", "uninstall", "configure"], "a failed plugin can still be switched off");
});

test("A11-163: a plugin whose create threw is failed with its own failing check's words, and a loaded plugin whose checks fail stays enabled with them on its row", () => {
  const down: PluginCheck = { name: "tracker key", ok: false, detail: "the Keychain holds no key for agent-org-linear", fix: "security add-generic-password -a \"$USER\" -s agent-org-linear -w" };
  const load = { ...NO_LOAD, refusals: [{ plugin: "linear", concern: "tracker" as const, why: "create broke" }] };
  const unbuilt = pluginOf(healthOf(FRESH, { load, checks: { linear: [down] } }), "linear");
  assert.deepEqual([unbuilt.state, unbuilt.failure], ["failed", { why: down.detail, fix: down.fix }]);
  const noCheck = pluginOf(healthOf(FRESH, { load, checks: { linear: [{ ...down, ok: true }] } }), "linear");
  assert.deepEqual(noCheck.failure, { why: "create broke", fix: "update atomaut, or the plugin" }, "when no check says why, the loader's words do");
  const loaded = pluginOf(healthOf(FRESH, { checks: { github: [{ name: "gh", ok: false, detail: "not logged in", fix: "gh auth login" }] } }), "github");
  assert.deepEqual([loaded.state, loaded.failure, loaded.checks.map(({ detail }) => detail)], ["enabled", null, ["not logged in"]]);
});

test("A11-163: a plugin that implements a contract major this atomaut does not read is failed by name, and cannot be installed", () => {
  const unread: CatalogPlugin = { ...defaultCatalog().plugins.find(({ name }) => name === "local")!, name: "far-future", contract: "2.0", dir: "/checkout/plugins/far-future", where: "bundled" };
  const base = defaultCatalog();
  const catalog = { ...base, plugins: [...base.plugins, unread] };
  const health = healthOf(FRESH, { catalog });
  const entry = pluginOf(health, "far-future");
  assert.deepEqual([entry.state, entry.failure?.why, entry.failure?.fix], ["failed", "plugin far-future implements exposure contract 2.0; this atomaut reads exposure 1.x: update atomaut, or use a plugin of a major it reads", "update atomaut, or update the plugin to a contract major atomaut reads"]);
  assert.match(entry.controls.refused.install ?? "", /implements exposure contract 2\.0/);
});

test("A11-163: a package the registry refused is a failed entry of its own, in the registry's words", () => {
  const refused = buildCatalog({ root: "/checkout", files: { directories: (path) => (path === "/checkout/plugins" ? ["broken"] : []), text: (path) => (path.endsWith("broken/package.json") ? "not json" : null), isFile: () => false } });
  assert.equal(refused.refusals.length, 1);
  const health = healthOf(FRESH, { catalog: { ...defaultCatalog(), refusals: refused.refusals } });
  assert.deepEqual(health.refused, [{ plugin: "broken", failure: { why: "plugin broken: package.json is not valid JSON", fix: "fix the plugin's package.json, or remove the plugin" } }]);
  assert.equal(health.concerns.flatMap(({ plugins }) => plugins).some(({ name }) => name === "broken"), false);
});

test("A11-163: messaging is read from the project's key: a plugin it names is installed, and its settings are not in the host block", () => {
  const messaging: MessagingState = { provider: "telegram", enabled: true, settings: { tokenFile: "~/.config/agent-org/bot.token" } };
  const health = healthOf(FRESH, { messaging });
  const telegram = pluginOf(health, "telegram");
  assert.deepEqual([telegram.state, telegram.installed, concernOf(health, "messaging").enabled], ["enabled", true, "telegram"]);
  assert.equal(telegram.secrets[0].command, String.raw`( umask 077; printf 'bot token: ' >&2; stty -echo; read -r SECRET; stty echo; printf '\n' >&2; printf '%s' "$SECRET" > ~/.config/agent-org/bot.token )`);
  const off = pluginOf(healthOf(FRESH, { messaging: { ...messaging, enabled: false } }), "telegram");
  assert.deepEqual([off.state, off.controls.offered], ["disabled", ["enable", "uninstall", "configure"]]);
});

test("A11-163: doctor's sections are the plugins a block names and any that failed, headed by concern, plugin, state, contract and where", () => {
  const health = healthOf({ tickets: { providers: { ...FRESH.tickets.providers, exposure: { provider: "tailscale", enabled: false } } } });
  const tracker = concernOf(health, "tracker");
  assert.deepEqual(sectionPlugins(tracker).map(({ name }) => name), ["linear"]);
  assert.equal(sectionHeader(tracker.label, sectionPlugins(tracker)[0]), "tracker: linear (enabled, contract 1.16, plugins/linear)");
  assert.deepEqual(sectionPlugins(concernOf(health, "exposure")).map(({ name }) => name), ["tailscale"], "a disabled plugin still has its section");
  assert.deepEqual(sectionPlugins(concernOf(health, "publisher")), [], "an optional concern with none has no plugin section");
});

test("A11-163: an entry names the schema keys of its own settings, so the page draws only those under its Configure", () => {
  const health = healthOf(FRESH);
  assert.ok(pluginOf(health, "linear").settingKeys.includes("tickets.providers.tracker.workingState"));
  assert.ok(pluginOf(health, "tailscale").settingKeys.includes("tickets.providers.exposure.tailnetPorts"));
  assert.equal(pluginOf(health, "local").settingKeys.includes("tickets.providers.exposure.tailnetPorts"), false, "a setting of another plugin of the concern is not its own");
  assert.deepEqual(pluginOf(health, "atomic").settingKeys, ["tickets.providers.reviewer.fallbackEngine", "tickets.providers.reviewer.fallbackModel"]);
});

test("A11-163: a value filled into a command is one word of it: a path with a space or a metacharacter is quoted, and a path with a ~ is left for the shell to expand", () => {
  assert.equal(fillCommand("cp key {value}", "/home/me/.config/agent-org/linear.key"), "cp key /home/me/.config/agent-org/linear.key");
  assert.equal(fillCommand("cp key {value}", "~/keys/linear.key"), "cp key ~/keys/linear.key");
  assert.equal(fillCommand("cp key {value}", "/home/me/my keys/linear.key"), "cp key '/home/me/my keys/linear.key'");
  assert.equal(fillCommand("cp key {value}", "/k/$(touch pwned);x"), "cp key '/k/$(touch pwned);x'", "a metacharacter is text");
  assert.equal(fillCommand("cp key {value}", "/k/it's"), String.raw`cp key '/k/it'\''s'`);
});

test("HEY-255: the install command adds --replace over another plugin, by a block or by its default, and only then", () => {
  const commandsOf = (health: PluginHealth, names: readonly string[]) => names.map((name) => pluginOf(health, name).installCommand);
  assert.deepEqual(commandsOf(healthOf(FRESH), ["atomic", "voice", "local", "tailscale"]), ["atomaut plugin install atomic", "atomaut plugin install voice", "atomaut plugin install local", "atomaut plugin install tailscale --replace"]);
  const telegram = pluginOf(healthOf(FRESH, { messaging: TICKET_ONLY_MESSAGING("voice") }), "telegram");
  assert.equal(telegram.installCommand, `atomaut plugin install telegram --replace --set 'tokenFile=~/.config/agent-org/telegram-token' --set 'chairmanFile=~/.config/agent-org/telegram-chairman.json'`);
});

test("HEY-255: a suggested value holding a single quote or a space reaches the command line as one word", () => {
  const base = defaultCatalog();
  const suggested = "~/my keys/it's $(touch pwned)";
  const plugins = base.plugins.map((plugin) => (plugin.name === "telegram" ? { ...plugin, settings: { tokenFile: { ...plugin.settings.tokenFile, atInstall: suggested } } } : plugin));
  const { installCommand } = pluginOf(healthOf(FRESH, { catalog: { ...base, plugins } }), "telegram");
  const words = spawnSync("sh", ["-c", String.raw`printf '%s\0' ${installCommand}`], { encoding: "utf8" }).stdout.split("\0").slice(0, -1);
  assert.deepEqual(words, ["atomaut", "plugin", "install", "telegram", "--set", `tokenFile=${suggested}`]);
});

test("A11-163: every secret command the shipped plugins show parses in the shells a person may have: zsh reads `read -p` as a coprocess, so none uses it", () => {
  const commands = defaultCatalog().plugins.flatMap((plugin) => Object.values(plugin.settings)).flatMap((entry) => (entry.setCommand === undefined ? [] : [entry.setCommand]));
  assert.ok(commands.length >= 6);
  for (const command of commands) assertParsedByEveryShell(command);
});

/** `command` prompts without `read -p`, and each shell that is installed parses it. */
function assertParsedByEveryShell(command: string): void {
  assert.doesNotMatch(command, /\bread\b[^;)]*\s-[a-z]*[ps]/, `a prompt is printed, not read with -p: ${command}`);
  const text = command.replaceAll(/\{value\|([^}]*)\}/g, "$1");
  const probes = { sh: spawnSync("sh", ["-n", "-c", text], { encoding: "utf8" }), bash: spawnSync("bash", ["-n", "-c", text], { encoding: "utf8" }), zsh: spawnSync("zsh", ["-n", "-c", text], { encoding: "utf8" }) };
  for (const [shell, probe] of Object.entries(probes)) if (probe.error === undefined) assert.equal(probe.status, 0, `${shell} parses ${command}: ${probe.stderr}`);
}

test("A11-163: the answer sent to the page carries the plugin the messaging key names and whether it is on, and none of the key's settings", () => {
  const messaging: MessagingState = { provider: "telegram", enabled: true, settings: { tokenFile: "~/.config/agent-org/bot.token", pasted: "123:SECRET-TOKEN" } };
  const health = healthOf(FRESH, { messaging });
  assert.deepEqual(health.messaging, { provider: "telegram", enabled: true, settings: {} });
  assert.doesNotMatch(JSON.stringify(health), /SECRET-TOKEN/);
});

const TICKET_ONLY_MESSAGING = (provider: string): MessagingState => ({ provider, enabled: true, settings: {}, place: HOST_MESSAGING });

test("HEY-176: on a ticket-only host voice's setting keys are named in tickets.messaging, and on a project host in messaging", () => {
  const onHost = pluginOf(healthOf(FRESH, { messaging: TICKET_ONLY_MESSAGING("voice") }), "voice").settingKeys;
  assert.ok(onHost.length > 0);
  assert.deepEqual(onHost.filter((key) => !key.startsWith("tickets.messaging.")), []);
  assert.deepEqual(onHost.filter((key) => key.startsWith("messaging.")), []);
  const onProject = pluginOf(healthOf(FRESH), "voice").settingKeys;
  assert.deepEqual(onProject, onHost.map((key) => key.replace("tickets.messaging.", "messaging.")));
});

test("HEY-176: on a ticket-only host telegram's token field says it sets tickets.messaging.tokenFile, and a tracker's key is unchanged", () => {
  const health = healthOf(FRESH, { platform: "linux", messaging: TICKET_ONLY_MESSAGING("telegram") });
  assert.equal(pluginOf(health, "telegram").secrets[0].field?.sets, "tickets.messaging.tokenFile");
  const linear = pluginOf(healthOf(FRESH, { platform: "linux", messaging: TICKET_ONLY_MESSAGING("telegram") }), "linear");
  assert.deepEqual(linear.settingKeys.filter((key) => key.startsWith("tickets.messaging.")), []);
});
