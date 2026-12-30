import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { pluginStates } from "../../ticket-mode/plugin-settings/plugins.ts";
import type { PluginState } from "../../ticket-mode/plugin-settings/plugins.types.ts";
import { repositoryViewArguments } from "../../ticket-port/repository-arguments.ts";
import type { ProgramRunner } from "../github-account/gh-account.types.ts";
import type { RunResult } from "../service.ts";
import type { ConventionsDependencies, ConventionsStep, ConventionsTarget, ConventionsUpdate, FileReader, InstallStep, MarketplaceEntry, PluginRecord, PluginStateOf, PluginUpdate, Run } from "./plugin-install.types.ts";

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const firstLine = (result: RunResult) => (result.stderr || result.stdout).trim().split("\n", 1)[0] || `exit ${result.status}`;
const marketplaceOf = (plugin: string) => plugin.slice(plugin.indexOf("@") + 1);

/**
 * The sentence for a marketplace that is listed with another source: it is left, and said.
 * @param entry the listed marketplace
 * @param repository the repository the plugin is added from
 */
const otherSource = (entry: MarketplaceEntry, repository: string) => `the marketplace ${entry.name} is listed from ${entry.repo ?? entry.source}, not from ${repository}: it is left as it is, and not replaced`;

/**
 * The plugin installed for every session, from its repository, and read back. Stops at the first step that cannot be done: a repository the person cannot
 * read, a marketplace `claude` cannot add, or an install that fails. Each step says its result; a step already done says so, and runs nothing.
 * The plugin is added as the person, because a conventions plugin may be private. It is read back the way a worker's session gets it, so the result is what a session would load.
 * @param target the plugin and the repository it comes from
 * @param target.plugin the plugin's name, with its marketplace after the `@`
 * @param target.repo the repository the plugin is added from
 * @param dependencies the plugin's state and the way programs are run
 * @param gh runs a `gh` command with the given arguments
 */
export function installConventions({ plugin, repo: repository }: ConventionsTarget, dependencies: ConventionsDependencies, gh: ProgramRunner): ConventionsStep {
  const visible = gh(repositoryViewArguments(repository));
  if (visible.status !== 0) return unreadableRepository(repository, visible);
  const marketplaces = listed(dependencies.run);
  if (marketplaces === null) return { lines: ["could not list Claude Code's marketplaces: is `claude` on PATH?"], installPath: null };
  const added = marketplaceStep(marketplaces.find(({ name }) => name === marketplaceOf(plugin)), repository, dependencies.run);
  if (added.failed) return { lines: [added.line], installPath: null };
  return installedConventions(plugin, added.line, dependencies);
}

function unreadableRepository(repository: string, visible: RunResult): ConventionsStep {
  return { lines: [`could not read ${repository} as your GitHub login: ${firstLine(visible)}. The plugin is private: run \`gh auth login\`, then \`atomaut onboard\` again.`], installPath: null };
}

function installedConventions(plugin: string, addedLine: string, dependencies: ConventionsDependencies): ConventionsStep {
  const installed = installStep(plugin, dependencies);
  const lines = [addedLine, installed.line];
  if (installed.failed) return { lines, installPath: null };
  return loadedConventions(plugin, lines, dependencies.stateOf(plugin));
}

function loadedConventions(plugin: string, lines: readonly string[], read: PluginState): ConventionsStep {
  if (read.loads !== true || read.installPath === null) {
    return { lines: [...lines, `${plugin} does not load for a worker's session: ${read.why ?? "its install record cannot be read"}`], installPath: null };
  }
  return { lines: [...lines, `${plugin} loads for a worker's session`], installPath: read.installPath };
}

/**
 * The marketplace step: `entry` is the listed marketplace with the plugin's marketplace name, and with none it is added from `repository` through `run`.
 * A listed marketplace from another source is left as it is, never replaced: replacing a working install is not a change onboard can prove safe.
 * @param entry the listed marketplace with the plugin's marketplace name, when one is listed
 * @param repository the repository the plugin is added from
 * @param run runs a program with its arguments
 */
function marketplaceStep(entry: MarketplaceEntry | undefined, repository: string, run: Run): InstallStep {
  if (entry === undefined) return addMarketplace(repository, run);
  const isFromRepository = entry.source === "github" && entry.repo === repository;
  return { line: isFromRepository ? `the marketplace ${entry.name} is from ${repository} already: unchanged` : otherSource(entry, repository), failed: false };
}

function addMarketplace(repository: string, run: Run): InstallStep {
  const added = run("claude", ["plugin", "marketplace", "add", repository]);
  if (added.status !== 0) return { line: `could not add the marketplace from ${repository}: ${firstLine(added)}`, failed: true };
  return { line: `added the marketplace from ${repository}`, failed: false };
}

/**
 * The install step: the plugin is installed at user scope, so every session gets it, unless its state already lists it for every folder.
 * @param plugin the plugin's name, with its marketplace after the `@`
 * @param dependencies the plugin's state and the way programs are run
 */
function installStep(plugin: string, dependencies: ConventionsDependencies): InstallStep {
  const state = dependencies.stateOf(plugin);
  if (state.installs.some(({ scope }) => scope === "user")) return { line: `${plugin} is installed for every folder already: unchanged`, failed: false };
  const installed = dependencies.run("claude", ["plugin", "install", plugin, "--scope", "user"]);
  if (installed.status !== 0) return { line: `could not install ${plugin}: ${firstLine(installed)}`, failed: true };
  return { line: `installed ${plugin} for every folder`, failed: false };
}

/**
 * The marketplaces listed now, or null when `claude` cannot list them.
 * @param run runs a program with its arguments
 */
function listed(run: Run): MarketplaceEntry[] | null {
  const result = run("claude", ["plugin", "marketplace", "list", "--json"]);
  return result.status === 0 ? marketplacesOf(result.stdout) : null;
}

/**
 * The marketplaces `claude plugin marketplace list --json` printed, or null when its text is not that list.
 * @param text the text `claude` printed
 */
export function marketplacesOf(text: string): MarketplaceEntry[] | null {
  const parsed = jsonOrNull(text);
  if (!Array.isArray(parsed)) return null;
  return parsed.filter(isObject).map((entry) => ({
    name: String(entry.name ?? ""),
    source: String(entry.source ?? ""),
    repo: typeof entry.repo === "string" ? entry.repo : null,
  }));
}

function jsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * The repository-sourced marketplaces of `plugins` (each `name@marketplace`) are updated, then each plugin in them. A marketplace from another source is not
 * updated here: its own refresh is not this install's to make. Says the version a plugin moved from and to; says nothing when it did not move.
 * It waits for no quiet moment, because Claude Code keeps each version of a plugin in a folder of its own: a session resolves its folder when it starts, so a running one keeps the copy it started with.
 * @param plugins the plugins to update, each `name@marketplace`
 * @param dependencies the plugin's state and the way programs are run
 */
export function updateConventions(plugins: readonly string[], dependencies: ConventionsDependencies): ConventionsUpdate {
  const marketplaces = listed(dependencies.run);
  if (marketplaces === null) return { said: [], failed: ["could not list Claude Code's marketplaces, so the conventions plugins were not updated"] };
  const updates = plugins.map((plugin) => updatePlugin(plugin, marketplaces, dependencies));
  return { said: updates.flatMap(({ said = [] }) => said), failed: updates.flatMap(({ failed = [] }) => failed) };
}

/**
 * Updates the marketplace of `plugin` and then the plugin, with `dependencies`, when `marketplaces` lists that marketplace from a repository.
 * @param plugin the plugin's name, with its marketplace after the `@`
 * @param marketplaces the marketplaces listed now
 * @param dependencies the plugin's state and the way programs are run
 */
function updatePlugin(plugin: string, marketplaces: readonly MarketplaceEntry[], dependencies: ConventionsDependencies): PluginUpdate {
  const name = marketplaceOf(plugin);
  const entry = marketplaces.find((listedEntry) => listedEntry.name === name);
  if (entry === undefined || entry.source !== "github" || entry.repo === null) return {};
  const refreshed = dependencies.run("claude", ["plugin", "marketplace", "update", name]);
  if (refreshed.status !== 0) return { failed: `could not update the marketplace ${name}: ${firstLine(refreshed)}` };
  return updateInstall(plugin, dependencies);
}

/**
 * Updates the plugin and says the version it moved by. A plugin rewritten in place in the same folder is not seen here: doctor's `plugin copy` row catches it, with the fix of bumping the version.
 * @param plugin the plugin's name, with its marketplace after the `@`
 * @param dependencies the plugin's state and the way programs are run
 */
function updateInstall(plugin: string, dependencies: ConventionsDependencies): PluginUpdate {
  const before = pluginVersion(dependencies.stateOf(plugin).installPath, dependencies.read);
  const updated = dependencies.run("claude", ["plugin", "update", plugin]);
  if (updated.status !== 0) return { failed: `could not update ${plugin}: ${firstLine(updated)}` };
  const after = pluginVersion(dependencies.stateOf(plugin).installPath, dependencies.read);
  return before === after ? {} : { said: `updated ${plugin} from ${before ?? "an unknown version"} to ${after ?? "an unknown version"}` };
}

/**
 * The version a plugin's manifest declares, or null when it has none it can read.
 * @param installPath the folder the plugin is installed in, or null when it is not
 * @param read reads a file's text; defaults to reading the file
 */
export function pluginVersion(installPath: string | null, read: FileReader = (path) => readFileSync(path, "utf8")): string | null {
  return installPath === null ? null : manifestVersion(installPath, read);
}

function manifestVersion(installPath: string, read: FileReader): string | null {
  try {
    const manifest: unknown = JSON.parse(read(join(installPath, ".claude-plugin", "plugin.json")));
    return isObject(manifest) && typeof manifest.version === "string" ? manifest.version : null;
  } catch {
    return null;
  }
}

/**
 * The plugin's state a conventions step reads, from an install record and a folder, through `pluginStates`, so onboard and update read the record the
 * same way.
 * @param folder the folder a session in the plugin would run from
 * @param record the install record, as read from disk or given
 */
export function stateOfRecord(folder: string, record: PluginRecord = {}): PluginStateOf {
  return (plugin) => {
    const { plugins } = pluginStates([plugin], folder, record);
    return plugins[0];
  };
}

/**
 * A program run as the person, with its output read back: a program that cannot start is a result with no status, and the reason in its stderr.
 * @param file the program to run
 * @param arguments_ the arguments it is run with
 * @param environment variables added to this process's own, when given
 */
export const runProgram = (file: string, arguments_: string[], environment?: Record<string, string | undefined>): RunResult => {
  const result = spawnSync(file, arguments_, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 600_000, ...(environment !== undefined && { env: { ...process.env, ...environment } }) });
  if (result.error) return { status: null, stdout: "", stderr: result.error.message };
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};
