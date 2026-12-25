// @ts-check
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { attempt, messageOf } from "../lib/attempt.ts";
import type { SchemaEntry } from "../ticket-mode/config-schema/config-schema.ts";
import { blockOf, CONCERNS, type Concern } from "./concerns.ts";
import { FAKES } from "./built-in.ts";
import type { Providers } from "../ticket-mode/providers/providers.types.ts";
import { PRIORITIES, type TrackerWriting } from "./contracts/tracker.ts";
import { type RenamedTools, renamedToolsRefusal } from "./renamed-tools.ts";
import { type Catalog, type CatalogPlugin, type CatalogRefusal, type ManifestData, NO_TOOLING, type Tooling } from "./manifest.ts";
import { CONTRACT_VERSION } from "./version.ts";

/** The tool's checkout: this file is `<root>/src/plugins/registry.ts`. Computed here, since `install/paths.ts` imports the readers that import this. */
export const TOOL_CHECKOUT = fileURLToPath(new URL("../../", import.meta.url));

const PLUGIN_NAME = /^[a-z][a-z0-9-]*$/;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
/**
 * Whether a relative path stays inside the directory it is joined to: no absolute path, and no `..` out of it.
 * @param path the relative path to check
 */
const isInsidePackage = (path: string): boolean => path !== "" && resolve("/package", path).startsWith(`/package${sep}`);
const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");

/**
 * What reading a package costs the registry: the directory listing and a file's text, so a test reads a fixture without a disk. A path that is not there is `[]` or `null`: that is
 * "no plugin here". A path that is there and cannot be read THROWS, and the registry refuses it by name: an unreadable plugin is never taken for an absent one.
 */
export type PackageFiles = Readonly<{ directories(path: string): readonly string[]; text(path: string): string | null; isFile(path: string): boolean }>;

const isAbsent = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";

const DISK: PackageFiles = {
  directories: (path) => {
    try {
      return readdirSync(path, { withFileTypes: true }).filter((entry) => entry.isDirectory() || entry.isSymbolicLink()).map(({ name }) => name).sort();
    } catch (error) {
      if (isAbsent(error)) return [];
      throw error;
    }
  },
  text: (path) => {
    try {
      return readFileSync(path, "utf8");
    } catch (error) {
      if (isAbsent(error)) return null;
      throw error;
    }
  },
  isFile: (path) => existsSync(path) && statSync(path).isFile(),
};

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const compiles = (pattern: string): boolean => {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
};

const isAnchoredPattern = (value: unknown): value is string => isText(value) && value.startsWith("^") && value.endsWith("$") && compiles(value);
const isRefusedInput = (item: unknown): boolean => isObject(item) && isText(item.input) && isText(item.refusal);
const isCreatedKeyShape = (value: unknown): boolean => isObject(value) && (value.wrapper === null || isText(value.wrapper)) && isStrings(value.fields) && value.fields.length > 0;
const namesEveryPriority = (value: unknown): boolean => isObject(value) && PRIORITIES.every((name) => typeof value[name] === "number");

const isSchemaEntry = (value: unknown): value is SchemaEntry => isObject(value) && ["key", "type", "explanation", "breaks"].every((field) => typeof value[field] === "string") && isObject(value.edit);

let memo: Catalog | null = null;

/**
 * The names of the settings a plugin takes in its block: its declared settings, less the parts of one (`key.path`), which the Settings page draws and the block does not hold.
 * @param plugin the plugin whose settings are named
 */
export const blockSettings = (plugin: Pick<CatalogPlugin, "settings">): string[] => Object.keys(plugin.settings).filter((name) => !name.includes("."));

/**
 * Whether a connector pattern is one of the catalog's trackers: `tickets.providers.tracker.connectors` takes it, and `tickets.connectors` keeps the rest.
 * @param catalog the catalog whose tracker plugins are searched
 * @param pattern the connector pattern to test, of any type
 */
export const isTrackerConnector = (catalog: Catalog, pattern: unknown): boolean => typeof pattern === "string"
  && catalog.plugins.some((plugin) => plugin.concern === "tracker" && ownsConnector(plugin, pattern));

/**
 * Whether a connector pattern of the host file names a tool of a server the plugin's tooling declares (`^mcp__<server>__...`): the pattern is the plugin's, and belongs in its block's `connectors`.
 * @param plugin the plugin whose tooling declares the servers
 * @param pattern the connector pattern to test
 */
export function ownsConnector(plugin: Pick<CatalogPlugin, "tooling">, pattern: string): boolean {
  const servers = plugin.tooling.connectorServers ?? plugin.tooling.mcpServers;
  return servers.some((server) => pattern.startsWith(`^mcp__${server}__`));
}

/**
 * What the tracker plugin the host names files a new-ticket run's tickets with (tracker contract 1.1, `TrackerWriting`), read from its manifest. REFUSES, naming the plugin, a tracker
 * that declares none: it cannot be asked to file a ticket.
 * @param providers the host file's providers, which name the tracker
 * @param catalog the catalog to read, this checkout's by default
 */
export function trackerWritingOf(providers: Providers, catalog: Catalog = defaultCatalog()): TrackerWriting {
  const { provider } = providers.blocks.tracker;
  const writing = pluginNamed(catalog, provider)?.tooling.writer;
  if (writing === undefined) throw new Error(`the tracker ${provider} declares no writer tooling (tracker contract 1.1), so a new-ticket run cannot file a ticket with it`);
  return writing;
}

/**
 * Every tracker plugin's renamed tools in `catalog`: every one's and not the enabled one's, as the hook reads their writers.
 * @param catalog the catalog whose tracker plugins are read
 */
export const trackerRenamedTools = (catalog: Catalog = defaultCatalog()): RenamedTools =>
  Object.fromEntries(catalog.plugins.flatMap(({ concern, tooling }) => (concern === "tracker" ? Object.entries(tooling.renamedTools ?? {}) : [])));

/** This checkout's catalog, read once per process. */
export function defaultCatalog(): Catalog {
  memo ??= buildCatalog();
  return memo;
}

/**
 * The catalog of a checkout: its bundled packages, then the fakes. A name taken twice refuses the later plugin, by name. `root` and `files` are a
 * test's; the default is this checkout on disk. A malformed package is one entry of `refusals`, not a throw, so doctor can say it and a host that does not enable it still starts.
 * @param options the checkout to read and how to read it
 * @param options.root the checkout's folder, this one's by default
 * @param options.files how the package files are read, from disk by default
 */
export function buildCatalog({ root = TOOL_CHECKOUT, files = DISK }: Readonly<{ root?: string; files?: PackageFiles }> = {}): Catalog {
  const refusals: CatalogRefusal[] = [];
  const plugins: CatalogPlugin[] = [];
  const bundled = packagesOf(root, files);
  for (const candidate of [...bundled, ...FAKES]) {
    if ("why" in candidate) refusals.push(candidate);
    else if (plugins.some(({ name }) => name === candidate.name)) refusals.push({ plugin: candidate.name, why: `plugin ${candidate.name} is named twice, and plugin names are unique: the ${candidate.where} plugin is refused, and the one found first stays` });
    else plugins.push(candidate);
  }
  return Object.freeze({ plugins: Object.freeze(plugins), refusals: Object.freeze(refusals) });
}

/**
 * Every bundled package of the checkout, or the refusal naming the plugins folder when it exists and cannot be listed.
 * Bundled packages are read from the checkout, not through `node_modules`, since a host installs atomaut with `--ignore-workspace`, which links no workspace package (ADR 0001).
 * @param root the checkout's folder, which holds `plugins/`
 * @param files how the package files are read
 */
function packagesOf(root: string, files: PackageFiles): (CatalogPlugin | CatalogRefusal)[] {
  const folder = join(root, "plugins");
  try {
    return files.directories(folder).map((name) => readPackage(root, name, files)).filter((read) => read !== null);
  } catch (error) {
    return [{ plugin: "plugins", why: `the plugins folder ${folder} cannot be read: ${messageOf(error)}` }];
  }
}

/**
 * One bundled package: the plugin, or the refusal naming it. A directory with no `agentOrg` field is not a plugin and is skipped (null).
 * A bundled package that declares `dependencies` is refused, since a host's install would not install them.
 * @param root the checkout's folder
 * @param directory the package's folder name under `plugins/`
 * @param files how the package files are read
 */
function readPackage(root: string, directory: string, files: PackageFiles): CatalogPlugin | CatalogRefusal | null {
  const dir = join(root, "plugins", directory);
  const read = attempt(() => files.text(join(dir, "package.json")));
  if (!read.ok) return { plugin: directory, why: `plugin ${directory}: package.json cannot be read: ${messageOf(read.error)}` };
  const text = read.value;
  if (text === null) return null;
  const parsed = attempt((): unknown => JSON.parse(text));
  if (!parsed.ok) return { plugin: directory, why: `plugin ${directory}: package.json is not valid JSON` };
  const manifest = parsed.value;
  if (!isObject(manifest) || manifest.agentOrg === undefined) return null;
  return pluginOfManifest({ manifest, dir, directory, files });
}

function pluginOfManifest({ manifest, dir, directory, files }: { manifest: Record<string, unknown>; dir: string; directory: string; files: PackageFiles }): CatalogPlugin | CatalogRefusal {
  const named = nameOf(manifest.agentOrg, directory);
  if (typeof named !== "string") return { plugin: directory, why: `plugin ${directory}: ${named.why}` };
  const refuse = (why: string): CatalogRefusal => ({ plugin: named, why: `plugin ${named}: ${why}` });
  const packageRefusal = packageRefusalOf(named, directory, manifest);
  if (packageRefusal !== null) return refuse(packageRefusal);
  const data = manifestOf(manifest.agentOrg, (entry) => files.isFile(join(dir, entry)));
  if (typeof data === "string") return refuse(data);
  return Object.freeze({ ...data, name: named, where: "bundled", dir });
}

function packageRefusalOf(name: string, directory: string, manifest: Record<string, unknown>): string | null {
  if (!PLUGIN_NAME.test(name)) return name === directory ? "its directory name must be lower-case letters, digits and hyphens, starting with a letter: it is the plugin's name"
    : "its agentOrg.name must be lower-case letters, digits and hyphens, starting with a letter";
  const dependencies = isObject(manifest.dependencies) ? Object.keys(manifest.dependencies) : [];
  if (dependencies.length === 0) return null;
  return `package.json declares dependencies (${dependencies.join(", ")}), which a host's install does not install: a bundled plugin imports core's types only and declares none (ADR 0001)`;
}

/**
 * The name a package's plugin goes by: the optional `agentOrg.name`, else the package's directory (`plugins/atomic-reviewer` is the plugin `atomic`, since live host files name it so).
 * A declared name that is not text is the reason the package is refused, which then names the directory.
 * @param declared the package's `agentOrg` field, as declared
 * @param directory the package's folder name, which names it when none is declared
 */
function nameOf(declared: unknown, directory: string): string | { why: string } {
  if (!isObject(declared) || declared.name === undefined) return directory;
  return typeof declared.name === "string" ? declared.name : { why: "agentOrg.name must be the plugin's name as text" };
}

/**
 * The manifest data of a package's `agentOrg` field, or the reason it is malformed. `entryExists` says whether a path inside the package is a file.
 * @param declared the package's `agentOrg` field, as declared
 * @param entryExists whether a path inside the package is a file
 */
function manifestOf(declared: unknown, entryExists: (entry: string) => boolean): ManifestData | string {
  if (!isObject(declared)) return "agentOrg must be an object";
  const core = coreFieldRefusal(declared);
  if (typeof core === "string") return core;
  const { entry } = declared;
  if (typeof entry !== "string" || !isInsidePackage(entry)) return "agentOrg.entry must be the entry module's path inside the package, such as \"index.ts\"";
  if (!entryExists(entry)) return `agentOrg.entry ${JSON.stringify(entry)} is not a file in the package`;
  const { setUp } = declared;
  const setUpRefused = setUp !== undefined && (typeof setUp !== "string" || setUp === "");
  if (setUpRefused) return "agentOrg.setUp must be a sentence saying what is set up, such as \"Linear connected as the tracker\"";
  return manifestDetailsOf(declared, entry, setUp);
}

function manifestDetailsOf(declared: Record<string, unknown>, entry: string, setUp: string | undefined): ManifestData | string {
  const { concern } = declared;
  const settings = settingsOf(concern as Concern, declared.settings);
  if (typeof settings === "string") return settings;
  const tooling = toolingOf(declared.tooling, concern as Concern);
  if (typeof tooling === "string") return tooling;
  const { spoken = false } = declared;
  if (typeof spoken !== "boolean") return "agentOrg.spoken must be true or false";
  return { concern: concern as Concern, contract: declared.contract as string, description: declared.description as string, ...(setUp === undefined ? {} : { setUp }), ...(spoken ? { spoken } : {}), entry, settings, tooling };
}

/**
 * Why the manifest's `concern`, `contract` and `description` are malformed, or null when all three are
 * well formed. The checks are the manifest's first three, in the order they are said.
 *
 * @param declared the package's `agentOrg` field, already known to be an object
 * @returns the first malformed field's reason, or null
 */
function coreFieldRefusal(declared: Record<string, unknown>): string | null {
  const { concern, contract, description } = declared;
  if (typeof concern !== "string" || !(CONCERNS as readonly string[]).includes(concern)) return `agentOrg.concern must be one of ${CONCERNS.join(", ")}, not ${JSON.stringify(concern)}`;
  if (typeof contract !== "string" || !CONTRACT_VERSION.test(contract)) return "agentOrg.contract must be \"<major>.<minor>\", such as \"1.0\"";
  if (typeof description !== "string" || description === "") return "agentOrg.description must be a sentence saying what the plugin does";
  return null;
}

/**
 * The tooling a manifest declares, or the reason it is wrong. An absent field is none. A `writer` is a tracker's only.
 * @param declared the manifest's `tooling` field, as declared
 * @param concern the manifest's concern
 */
function toolingOf(declared: unknown, concern: Concern): Tooling | string {
  if (declared === undefined) return NO_TOOLING;
  if (!isObject(declared)) return "agentOrg.tooling must be an object of mcpServers, connectors and skills";
  const { mcpServers = [], connectors = [], skills = [], connectorServers, writer, renamedTools } = declared;
  if (!isStrings(mcpServers)) return "agentOrg.tooling.mcpServers must be a list of server names";
  if (!isStrings(connectors) || !connectors.every((pattern) => pattern.startsWith("^mcp__"))) return "agentOrg.tooling.connectors must be a list of patterns anchored at \"^mcp__\"";
  if (!isStrings(skills)) return "agentOrg.tooling.skills must be a list of Claude Code skill names";
  if (connectorServers !== undefined && !isStrings(connectorServers)) return "agentOrg.tooling.connectorServers must be a list of server names";
  const tooling = toolingWithWriter({ mcpServers, connectors, skills, connectorServers, writer, concern });
  return typeof tooling === "string" || renamedTools === undefined ? tooling : toolingWithRenames(tooling, renamedTools, concern);
}

/**
 * The `tooling` with its `renamedTools` settled: a tracker's by its `concern`, or the reason they are wrong.
 * @param tooling the tooling, settled except for its renames
 * @param renamedTools the manifest's `renamedTools` field, as declared
 * @param concern the manifest's concern
 */
function toolingWithRenames(tooling: Tooling, renamedTools: unknown, concern: Concern): Tooling | string {
  if (concern !== "tracker") return `agentOrg.tooling.renamedTools is a tracker's: a ${concern} plugin's tools are not judged by name`;
  return renamedToolsRefusal(renamedTools) ?? { ...tooling, renamedTools: renamedTools as RenamedTools };
}

/**
 * The tooling with its `writer` settled: the lists as validated, plus the writer when the manifest
 * declares one -- a tracker's, or the reason it is wrong for this concern.
 *
 * @param lists the validated lists and the declared writer
 * @param lists.mcpServers the validated MCP server names
 * @param lists.connectors the validated connector patterns
 * @param lists.skills the validated skill names
 * @param lists.connectorServers the validated connector server names, or undefined for none
 * @param lists.writer the declared `writer`, or undefined for none
 * @param lists.concern the manifest's concern, which decides whether a writer is allowed
 * @returns the tooling, or the writer's reason
 */
function toolingWithWriter({ mcpServers, connectors, skills, connectorServers, writer, concern }: { mcpServers: string[]; connectors: string[]; skills: string[]; connectorServers: string[] | undefined; writer: unknown; concern: Concern; }): Tooling | string {
  if (writer === undefined) return { mcpServers, connectors, skills, ...(connectorServers === undefined ? {} : { connectorServers }) };
  const written = trackerWriterOf(writer, concern);
  if (typeof written === "string") return written;
  return { mcpServers, connectors, skills, ...(connectorServers === undefined ? {} : { connectorServers }), writer: written };
}

/**
 * The `writer` a tracker's tooling declares, or the reason it is wrong: only a tracker's tooling files tickets.
 *
 * @param writer the declared `writer`, as the manifest holds it
 * @param concern the manifest's concern, which decides whether a writer is allowed
 * @returns the writer's data, or the reason it is wrong
 */
function trackerWriterOf(writer: unknown, concern: Concern): TrackerWriting | string {
  if (concern !== "tracker") return `agentOrg.tooling.writer is a tracker's: ${concern} plugins file no tickets`;
  if (!isObject(writer)) return "agentOrg.tooling.writer must be an object";
  return writerOf(writer);
}

/**
 * The `writer` a tracker's tooling declares (contract 1.1, `TrackerWriting`), or the reason it is wrong.
 * @param declared the manifest's `writer` object, as declared
 */
function writerOf(declared: Record<string, unknown>): TrackerWriting | string {
  const at = "agentOrg.tooling.writer";
  const { label, createTool, attachTools, filingTools, refusedInputs, attachTicketInput, createdKey, priorities, readTools, briefNote } = declared;
  if (!isText(label) || !isText(briefNote) || !isText(attachTicketInput)) return `${at} must name a label, a briefNote and the attachTicketInput`;
  const tools = writerToolsRefusal({ createTool, attachTools, filingTools });
  if (tools !== null) return tools;
  if (!Array.isArray(refusedInputs) || !refusedInputs.every(isRefusedInput)) return `${at}.refusedInputs must be a list of { input, refusal }`;
  if (!isCreatedKeyShape(createdKey)) return `${at}.createdKey must be { wrapper, fields }`;
  if (!namesEveryPriority(priorities)) return `${at}.priorities must give a number for each of ${PRIORITIES.join(", ")}`;
  if (!isStrings(readTools) || readTools.length === 0) return `${at}.readTools must be a list of the tool names the writer reads duplicates with`;
  return { label, createTool: createTool as string, attachTools: attachTools as string[], filingTools: filingTools as string, refusedInputs: refusedInputs as TrackerWriting["refusedInputs"], attachTicketInput, createdKey: createdKey as TrackerWriting["createdKey"], priorities: priorities as TrackerWriting["priorities"], readTools, briefNote };
}

/**
 * Why the writer's granted tools are malformed, or null when they are well formed: the tool names and
 * their `mcp__` prefixes, the filing pattern's anchors, and the filing pattern matching every tool the
 * writer is granted.
 *
 * @param tools the writer's granted tools as the manifest declared them
 * @param tools.createTool the tool that files tickets
 * @param tools.attachTools the tools that attach to tickets
 * @param tools.filingTools the filing pattern
 * @returns the first malformed reason, or null
 */
function writerToolsRefusal({ createTool, attachTools, filingTools }: { createTool: unknown; attachTools: unknown; filingTools: unknown; }): string | null {
  const at = "agentOrg.tooling.writer";
  if (!isText(createTool) || !createTool.startsWith("mcp__")) return `${at}.createTool must be a tool name starting \"mcp__\"`;
  if (!isStrings(attachTools) || !attachTools.every((tool) => tool.startsWith("mcp__"))) return `${at}.attachTools must be a list of tool names starting \"mcp__\"`;
  if (!isAnchoredPattern(filingTools)) return `${at}.filingTools must be a regular expression anchored with ^ and $`;
  const filing = new RegExp(filingTools);
  const ungranted = [createTool, ...attachTools].find((tool) => !filing.test(tool));
  if (ungranted !== undefined) return `${at}.filingTools must match every tool the writer is granted, and does not match ${ungranted}`;
  return null;
}

/**
 * The settings a manifest declares, each keyed `tickets.providers.<block>.<name>`, or the reason one is wrong. Messaging has no block: its settings are keys of the project's `messaging`
 * (`messaging.<name>` in `project.json`). That is the project's form: a ticket-only host reads the same setting at `tickets.messaging.<name>`
 * in `host.json`, and `messagingKeyAt` resolves the key where the page shows it. A name with a dot (`key.path`) is a part of the setting before the dot, which the Settings page draws
 * as a row of its own: it must follow a setting the manifest declares, and it is not a setting of the block (`blockSettings`).
 * @param concern the manifest's concern
 * @param declared the manifest's `settings` field, as declared
 */
function settingsOf(concern: Concern, declared: unknown): Readonly<Record<string, SchemaEntry>> | string {
  if (declared === undefined) return {};
  if (!isObject(declared)) return "agentOrg.settings must be an object of settings by name";
  const block = blockOf(concern);
  const keyPrefix = block === null ? "messaging" : `tickets.providers.${block}`;
  const file = block === null ? "project.json" : "host.json";
  for (const [name, entry] of Object.entries(declared)) {
    const refusal = settingRefusalOf(name, entry, { concern, keyPrefix, file, declared });
    if (refusal !== null) return refusal;
  }
  return declared as Readonly<Record<string, SchemaEntry>>;
}

/** Where a manifest's settings are configured: the `concern`, the `keyPrefix` of each key, the `file`, and all it `declared`. */
type SettingsPlace = Readonly<{ concern: Concern; keyPrefix: string; file: string; declared: Record<string, unknown> }>;

/**
 * Why the setting `name`, declared as `entry`, is wrong for its `place`, or null.
 * @param name the setting's name
 * @param entry the setting's schema entry
 * @param place where the manifest's settings are configured
 */
function settingRefusalOf(name: string, entry: unknown, place: SettingsPlace): string | null {
  if (!isSchemaEntry(entry)) return `agentOrg.settings.${name} must be a schema entry with a key, type, explanation, breaks and edit`;
  return placeRefusalOf(name, entry, place) ?? secretRefusalOf(name, entry) ?? enterRefusalOf(name, entry) ?? atInstallRefusalOf(name, entry) ?? placeholderRefusalOf(name, entry) ?? partRefusalOf(name, place.declared);
}

function placeRefusalOf(name: string, entry: SchemaEntry, { concern, keyPrefix, file }: SettingsPlace): string | null {
  if (entry.key !== `${keyPrefix}.${name}`) return `agentOrg.settings.${name}.key must be ${keyPrefix}.${name}, not ${JSON.stringify(entry.key)}`;
  if (entry.file !== file) return `agentOrg.settings.${name}.file must be ${file}: ${concern} is configured there, not in ${JSON.stringify(entry.file)}`;
  return null;
}

/**
 * Every secret has the command that sets it, which the page shows: why `entry`, the setting `name`, has none that is text, or null.
 * @param name the setting's name
 * @param entry the setting's schema entry
 */
function secretRefusalOf(name: string, entry: SchemaEntry): string | null {
  if (entry.secret !== undefined && !isText(entry.setCommand)) return `agentOrg.settings.${name} is a secret (${entry.secret}) and must declare setCommand, the exact command that sets it: the Plugins page shows it`;
  if (entry.setCommand !== undefined && !isText(entry.setCommand)) return `agentOrg.settings.${name}.setCommand must be the command as text`;
  return null;
}

/**
 * A part of a list's items (`gh.leadsWorkspaces[].id`) is a part of the list (`gh.leadsWorkspaces`): why `name` is a part of a setting `declared` lacks, or null.
 * @param name the setting's name, which may be a part of a list
 * @param declared the manifest's settings, by name
 */
function partRefusalOf(name: string, declared: Record<string, unknown>): string | null {
  const parent = name.includes(".") ? name.slice(0, name.lastIndexOf(".")).replace(/\[\]$/, "") : null;
  if (parent !== null && !(parent in declared)) return `agentOrg.settings.${name} is a part of ${parent}, which the manifest does not declare`;
  return null;
}

/**
 * A setting the page asks for at install gives the value it suggests: why the `atInstall` of `entry`, the setting `name`, is not non-empty text, or null.
 * @param name the setting's name
 * @param entry the setting's schema entry
 */
function atInstallRefusalOf(name: string, entry: SchemaEntry): string | null {
  if (entry.atInstall === undefined || isText(entry.atInstall)) return null;
  return `agentOrg.settings.${name}.atInstall must be the value the page suggests, as non-empty text`;
}

/**
 * A setting only the person can write: why the `placeholder` of `entry`, the setting `name`, is not `<…>` text, or stands beside an `atInstall`, or null.
 * @param name the setting's name
 * @param entry the setting's schema entry
 */
function placeholderRefusalOf(name: string, entry: SchemaEntry): string | null {
  if (entry.placeholder === undefined) return null;
  if (entry.atInstall !== undefined) return `agentOrg.settings.${name} declares both atInstall and placeholder: a setting has a value to suggest or it has none`;
  if (isText(entry.placeholder) && entry.placeholder.startsWith("<") && entry.placeholder.endsWith(">")) return null;
  return `agentOrg.settings.${name}.placeholder must be text in angle brackets, such as "<your value>"`;
}

/**
 * Why a setting's `enter` is wrong, or null: only a secret is entered on the page, only as a `token`, and only where its command names the place it goes when the file names none
 * (`{value|fallback}`), since that is where the instance stores it.
 * @param name the setting's name
 * @param entry the setting's schema entry
 */
function enterRefusalOf(name: string, entry: SchemaEntry): string | null {
  if (entry.enter === undefined) return null;
  if (entry.enter !== "token") return `agentOrg.settings.${name}.enter must be "token", not ${JSON.stringify(entry.enter)}`;
  if (entry.secret === undefined) return `agentOrg.settings.${name}.enter is for a secret: declare secret ("path" or "keychain") with it`;
  if (!/\{value\|[^}]+\}/.test(entry.setCommand ?? "")) return `agentOrg.settings.${name}.enter needs setCommand to name where the secret goes by default, as {value|<place>}`;
  return null;
}

/**
 * The plugin of this name, or undefined.
 * @param catalog the catalog to search
 * @param name the plugin's name
 */
export const pluginNamed = (catalog: Catalog, name: string): CatalogPlugin | undefined => catalog.plugins.find((plugin) => plugin.name === name);

/**
 * The catalog's plugins of one concern, in catalog order.
 * @param catalog the catalog to search
 * @param concern the concern the plugins have
 */
export const pluginsOfConcern = (catalog: Catalog, concern: Concern): readonly CatalogPlugin[] => catalog.plugins.filter((plugin) => plugin.concern === concern);
