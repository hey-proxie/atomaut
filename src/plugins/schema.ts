// @ts-check
import { SCHEMA } from "../ticket-mode/config-schema/config-schema.ts";
import type { SchemaEntry } from "../ticket-mode/config-schema/config-schema.types.ts";
import { blockOf, type ProviderBlock } from "./concerns.ts";
import type { Catalog } from "./manifest.types.ts";
import { defaultCatalog } from "./registry.ts";
import type { DefaultSchemaCache } from "./schema.types.ts";

/**
 * An entry's identity: a key is described once per file (`schema` is a key of both the host file and a project's).
 * @param entry the schema entry whose identity this is
 * @param entry.file the file the key belongs to
 * @param entry.key the setting's key
 */
const entryId = ({ file, key }: SchemaEntry): string => `${file} ${key}`;

/**
 * The keys of a block that only plugins OTHER than `provider` declare: with two trackers in the catalog, the settings of the one a host does not name. The Settings page draws
 * them as not in use, since the block refuses them while `provider` is named, and an edit of one would always be refused.
 * @param block the block whose keys are listed
 * @param provider the plugin the host file names in that block
 * @param catalog the plugins to read, this checkout's by default
 */
export function keysOfOtherPlugins(block: ProviderBlock, provider: string, catalog: Catalog = defaultCatalog()): ReadonlySet<string> {
  const ofBlock = catalog.plugins.filter((plugin) => blockOf(plugin.concern) === block);
  const named = new Set(ofBlock.filter(({ name }) => name === provider).flatMap((plugin) => Object.values(plugin.settings).map(({ key }) => key)));
  return new Set(ofBlock.filter(({ name }) => name !== provider).flatMap((plugin) => Object.values(plugin.settings).map(({ key }) => key)).filter((key) => !named.has(key)));
}

const memo: DefaultSchemaCache = { entries: null };

/**
 * The schema of this checkout's catalog, built once per process. Every reader of the schema uses this, rather than `SCHEMA`.
 */
export function defaultSchema(): readonly SchemaEntry[] {
  memo.entries ??= schemaOf(defaultCatalog());
  return memo.entries;
}

/**
 * The schema entries of a catalog: the core entries, then each plugin's settings after the `enabled` entry of the block the plugin's concern is configured in.
 * A bundled plugin declares its settings in its manifest, since `config-schema.ts` imports nothing and holds only the keys core reads.
 * @param catalog the catalog whose plugins' settings are added
 */
export function schemaOf(catalog: Catalog): readonly SchemaEntry[] {
  const held = new Set(SCHEMA.map(entryId));
  const added = new Map<string, SchemaEntry[]>();
  for (const plugin of catalog.plugins) {
    const block = blockOf(plugin.concern);
    if (block !== null) addAfter(added, `tickets.providers.${block}.enabled`, takeUnheld(plugin, held));
  }
  return SCHEMA.flatMap((entry) => [entry, ...(added.get(entry.key) ?? [])]);
}

/**
 * Puts `entries` among those `added` holds to follow the schema's `key`.
 * @param added the entries to follow each schema key, by key
 * @param key the schema key the entries follow
 * @param entries the entries to add after it
 */
function addAfter(added: Map<string, SchemaEntry[]>, key: string, entries: readonly SchemaEntry[]): void {
  added.set(key, [...(added.get(key) ?? []), ...entries]);
}

/**
 * The settings of `plugin` that no earlier entry is in `held` for, which are added to it. A key an earlier entry holds is not added again, since the built-ins' entries are still core's.
 * @param plugin the catalog plugin whose settings are taken
 * @param held the entry identities already taken
 */
function takeUnheld(plugin: Catalog["plugins"][number], held: Set<string>): SchemaEntry[] {
  const entries = Object.values(plugin.settings).filter((entry) => !held.has(entryId(entry)));
  for (const entry of entries) held.add(entryId(entry));
  return entries;
}
