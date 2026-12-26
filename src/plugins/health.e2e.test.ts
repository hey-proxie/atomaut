/**
 * The commands the page shows, put to the real shells: a suggested value reaches the command line as one word, and every secret command parses.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure: a host object and the real catalog; the programs are shells that are handed text
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { resolveProviders } from "../ticket-mode/providers/providers.ts";
import { pluginHealth } from "./health.ts";
import { defaultCatalog } from "./registry.ts";

const FRESH = { tickets: { providers: { tracker: { provider: "linear", enabled: true }, codeHost: { provider: "github", enabled: true } } } };

function installCommandOfTelegram(catalog: ReturnType<typeof defaultCatalog>): string {
  const messaging = { provider: null, why: "project.json has no messaging key, so messaging is off" };
  const load = { loaded: [], unbuilt: [], refusals: [] };
  const health = pluginHealth({ catalog, providers: resolveProviders(FRESH, catalog), messaging, load, checks: {}, messagingFailure: null, version: "v9.9.9" });
  return health.concerns.flatMap((entry) => entry.plugins).find((entry) => entry.name === "telegram")!.installCommand;
}

test("HEY-255: a suggested value holding a single quote or a space reaches the command line as one word", () => {
  const base = defaultCatalog();
  const suggested = "~/my keys/it's $(touch pwned)";
  const plugins = base.plugins.map((plugin) => (plugin.name === "telegram" ? { ...plugin, settings: { tokenFile: { ...plugin.settings.tokenFile, atInstall: suggested } } } : plugin));
  const installCommand = installCommandOfTelegram({ ...base, plugins });
  const words = spawnSync("sh", ["-c", String.raw`printf '%s\0' ${installCommand}`], { encoding: "utf8" }).stdout.split("\0").slice(0, -1);
  assert.deepEqual(words, ["atomaut", "plugin", "install", "telegram", "--set", `tokenFile=${suggested}`]);
});

test("A11-163: every secret command the shipped plugins show parses in the shells a person may have: zsh reads `read -p` as a coprocess, so none uses it", () => {
  const commands = defaultCatalog().plugins.flatMap((plugin) => Object.values(plugin.settings)).flatMap((entry) => (entry.setCommand === undefined ? [] : [entry.setCommand]));
  assert.ok(commands.length >= 6);
  for (const command of commands) assert.doesNotMatch(command, /\bread\b[^;)]*\s-[a-z]*[ps]/, `a prompt is printed, not read with -p: ${command}`);
  assertParsedByEveryShell(commands);
});

/** Each shell that is installed parses every one of `commands`, each in a function of its own, so that one command's open quote or bracket cannot be closed by the next. */
function assertParsedByEveryShell(commands: readonly string[]): void {
  const script = commands.map((command, index) => `command_${index}() {\n${command.replaceAll(/\{value\|([^}]*)\}/g, "$1")}\n}`).join("\n");
  const probes = { sh: spawnSync("sh", ["-n", "-c", script], { encoding: "utf8" }), bash: spawnSync("bash", ["-n", "-c", script], { encoding: "utf8" }), zsh: spawnSync("zsh", ["-n", "-c", script], { encoding: "utf8" }) };
  for (const [shell, probe] of Object.entries(probes)) if (probe.error === undefined) assert.equal(probe.status, 0, `${shell}: ${probe.stderr}\n${script}`);
}
