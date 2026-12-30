/** A plugin as core knows it: the catalog, the data half of its manifest, and what was loaded. What its code half exports and is given is under `manifest/`. */
import type { SchemaEntry } from "../ticket-mode/config-schema/config-schema.types.ts";
import type { Concern } from "./concerns.ts";
import type { TrackerWriting } from "./contracts/tracker-records.types.ts";
import type { PluginModule } from "./manifest/module.types.ts";
import type { RenamedTools } from "./renamed-tools.types.ts";

/** Every plugin atomaut knows, and what it refused. */
export type Catalog = Readonly<{ plugins: readonly CatalogPlugin[]; refusals: readonly CatalogRefusal[] }>;

/** A plugin as the registry lists it. */
export type CatalogPlugin = ManifestData & Readonly<{ name: string; where: Where; dir: string | null }>;

/** A plugin the registry refused, by name, and why. It is not in the catalog's plugins. */
export type CatalogRefusal = Readonly<{ plugin: string; why: string }>;

/** A plugin that was loaded: the plugin, the implementation `create` returned, and its doctor rows and onboard steps. */
export type LoadedPlugin = Readonly<{ plugin: CatalogPlugin; implementation: unknown; module: PluginModule }>;

/** The data half, as `package.json`'s `agentOrg` field holds it. `settings` is by setting name, each entry keyed `tickets.providers.<block>.<name>`. */
export type ManifestData = Readonly<{
  concern: Concern;
  /** `<major>.<minor>` of the concern's contract this plugin implements. */
  contract: string;
  description: string;
  /** What onboard says once the plugin is set up, as a person reads it ("Linear connected as the tracker", A11-222); absent, onboard says the description. */
  setUp?: string;
  /** A messaging plugin whose provider declares `capabilities.spoken` (messaging contract 1.2), said here so that it is known without building one. */
  spoken?: boolean;
  /** The entry module's path inside the plugin's directory, or null for a plugin whose code is not a bundled module. */
  entry: string | null;
  settings: Readonly<Record<string, SchemaEntry>>;
  tooling: Tooling;
}>;

/**
 * What a plugin's workers need on a host: the MCP servers, the connector allow-list patterns (anchored at `^mcp__`) and the Claude Code skills. `connectorServers` names the MCP
 * servers whose tools the plugin's connector patterns may name, so a pattern in the host file's `tickets.connectors` that starts `^mcp__<server>__` is recognised as the plugin's
 * (absent: `mcpServers`). `writer` is a tracker's (contract 1.1): what a new-ticket run files with.
 * `renamedTools` is a tracker's too (HEY-285): the old name each renamed tool of its server stands for.
 */
export type Tooling = Readonly<{ mcpServers: readonly string[]; connectors: readonly string[]; skills: readonly string[]; connectorServers?: readonly string[]; writer?: TrackerWriting; renamedTools?: RenamedTools }>;

/** Where a plugin's code lives: in `plugins/<name>` (bundled), or in `src/plugins/fakes` (a fake). */
export type Where = "bundled" | "fake";
