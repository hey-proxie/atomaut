// @ts-check

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { attempt, messageOf } from "../lib/attempt.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import type { Providers } from "../ticket-mode/providers/providers.types.ts";
import { FAKES } from "./built-in.ts";
import { type Concern } from "./concerns.ts";
import type { TrackerWriting } from "./contracts/tracker-records.types.ts";
import type { Catalog, CatalogPlugin, CatalogRefusal } from "./manifest.types.ts";
import type { CatalogOptions, DefaultCatalogCache, PackageFiles } from "./registry.types.ts";
import { pluginOfManifest } from "./registry/package-manifest.ts";
import { isObject } from "./registry/value-shapes.ts";
import type { RenamedTools } from "./renamed-tools.types.ts";

/** The tool's checkout: this file is `<root>/src/plugins/registry.ts`. Computed here, since `install/paths.ts` imports the readers that import this. */
export const TOOL_CHECKOUT = fileURLToPath(new URL("../../", import.meta.url));

const isAbsent = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";

const DISK: PackageFiles = {
  directories: (path) => {
    try {
      return readdirSync(path, { withFileTypes: true }).filter((entry) => entry.isDirectory() || entry.isSymbolicLink()).map(({ name }) => name).toSorted(compareCodeUnits);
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

const memo: DefaultCatalogCache = { catalog: null };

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
  && catalog.plugins.some((plugin) => plugin.concern === "tracker" && doesOwnConnector(plugin, pattern));

/**
 * Whether a connector pattern of the host file names a tool of a server the plugin's tooling declares (`^mcp__<server>__...`): the pattern is the plugin's, and belongs in its block's `connectors`.
 * @param plugin the plugin whose tooling declares the servers
 * @param pattern the connector pattern to test
 */
export function doesOwnConnector(plugin: Pick<CatalogPlugin, "tooling">, pattern: string): boolean {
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
  memo.catalog ??= buildCatalog();
  return memo.catalog;
}

/**
 * The catalog of a checkout: its bundled packages, then the fakes. A name taken twice refuses the later plugin, by name. `root` and `files` are a
 * test's; the default is this checkout on disk. A malformed package is one entry of `refusals`, not a throw, so doctor can say it and a host that does not enable it still starts.
 * @param options the checkout to read and how to read it
 * @param options.root the checkout's folder, this one's by default
 * @param options.files how the package files are read, from disk by default
 */
export function buildCatalog({ root = TOOL_CHECKOUT, files = DISK }: CatalogOptions = {}): Catalog {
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
  const pluginDirectory = join(root, "plugins", directory);
  const read = attempt(() => files.text(join(pluginDirectory, "package.json")));
  if (!read.ok) return { plugin: directory, why: `plugin ${directory}: package.json cannot be read: ${messageOf(read.error)}` };
  const text = read.value;
  if (text === null) return null;
  const parsed = attempt((): unknown => JSON.parse(text));
  if (!parsed.ok) return { plugin: directory, why: `plugin ${directory}: package.json is not valid JSON` };
  const manifest = parsed.value;
  if (!isObject(manifest) || manifest.agentOrg === undefined) return null;
  return pluginOfManifest({ manifest, dir: pluginDirectory, directory, files });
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

/** Re-exported for the held test files that import it from here. */
export type { PackageFiles } from "./registry.types.ts";
