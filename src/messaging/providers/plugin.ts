// @ts-check
import { homedir } from "node:os";
import { join } from "node:path";
import { realPluginDeps } from "../../plugins/active.ts";
import { importPlugin } from "../../plugins/loader.ts";
import type { Catalog, CatalogPlugin, PluginDeps, PluginModule, PluginSettings } from "../../plugins/manifest.ts";
import { defaultCatalog, pluginNamed } from "../../plugins/registry.ts";
import { knownProviders } from "../config.ts";
import type { MessagingOn } from "../config.types.ts";
import { messagingHelpers } from "./plugin-helpers.ts";
import type { MessagingProvider } from "./provider-contract.ts";
import { gateHelpers } from "../../plugins/reviewing-gate.ts";

/**
 * What a caller may inject: its `fetch`, its clock and where its lines go (the real ones when absent), and a test's own catalog and importer.
 * A command gets its provider through this module and imports none, and a command that injects its own keeps it: the registry is only the default.
 * A wrong secret file is refused by the core's own reader (`SecretFileRefusal`), so every caller's handling of that refusal is unchanged.
 */
export type MessagingContext = Readonly<{
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
  env?: Readonly<Record<string, string | undefined>>;
  home?: string;
  catalog?: Catalog;
  importModule?: (url: string) => Promise<unknown>;
}>;

/** A messaging plugin the project names that cannot run here: not a bundled plugin of this checkout, or one the loader refuses. */
export class MessagingPluginRefusal extends Error {}

/**
 * The provider that also listens (`listen`, messaging contract 1.1), for the listener: it reads the token and the chairman's chat id, and not the announcements channel, since a listener never announces.
 * @param config the messaging settings that name the provider and its files
 * @param context what the caller injects, or nothing for the real ones
 */
export async function messagingListener(config: MessagingOn, context: MessagingContext = {}): Promise<MessagingProvider> {
  return builtProvider(config.provider, pluginSettingsOf({ ...config, announcementsFile: null }, { conversation: true }), context);
}

/** The provider the plugin named `name` builds from `settings` in `context`. REFUSES a spoken one whose manifest does not say so, which `chairman:reply --dry-run` would show as written text. */
async function builtProvider(name: string, settings: PluginSettings, context: MessagingContext): Promise<MessagingProvider> {
  const { plugin, module } = await loadMessagingModule(name, context);
  const provider = module.create(settings, messagingPluginDeps(context)) as MessagingProvider;
  if (provider.capabilities?.spoken === true && plugin.spoken !== true) {
    throw new MessagingPluginRefusal(`the messaging plugin ${name} was refused: its provider is spoken and its manifest does not say "agentOrg.spoken": true`);
  }
  return provider;
}

/** Whether the manifest of the plugin named `name` in `catalog` says its provider is spoken: read without building it. */
export const isSpokenProvider = (name: string, catalog: Catalog = defaultCatalog()): boolean => pluginNamed(catalog, name)?.spoken === true;

/**
 * The plugin a configuration names, and its module: REFUSED by name when it is not a bundled plugin.
 * @param provider the plugin name the configuration gives as `messaging.provider`
 * @param context the catalog and the importer a test may replace
 * @param context.catalog the plugin catalog, the bundled registry when absent
 * @param context.importModule the importer a test may replace, if given
 */
export async function loadMessagingModule(provider: string, { catalog = defaultCatalog(), importModule }: Pick<MessagingContext, "catalog" | "importModule"> = {}): Promise<Readonly<{ plugin: CatalogPlugin; module: PluginModule }>> {
  const plugin = pluginNamed(catalog, provider);
  if (plugin === undefined || plugin.concern !== "messaging" || plugin.where !== "bundled") {
    throw new MessagingPluginRefusal(`messaging.provider ${JSON.stringify(provider)} is not a messaging plugin this checkout runs: \`atomaut plugin list\` shows them`);
  }
  return { plugin, module: await importOrRefuse(plugin, provider, importModule) };
}

/** The module of `plugin`, which the configuration names `provider`, imported with `importModule`: a loader's refusal is this one's. */
async function importOrRefuse(plugin: CatalogPlugin, provider: string, importModule: MessagingContext["importModule"]): Promise<PluginModule> {
  try {
    return await importPlugin(plugin, importModule);
  } catch (error) {
    throw new MessagingPluginRefusal(`the messaging plugin ${provider} was refused: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * The settings the plugin takes from a configuration: its own keys, and the files its `messaging` key names, already resolved. `summary` and `milestones` are the core's and are not given.
 * @param config the messaging settings the plugin takes its keys from
 * @param extra keys that override the others, none by default
 */
export function pluginSettingsOf(config: MessagingOn, extra: PluginSettings = {}): PluginSettings {
  return { ...config.plugin, tokenFile: config.tokenFile, chairmanFile: config.chairmanFile, announcementsFile: config.announcementsFile, ...extra };
}

/**
 * The deps a messaging plugin runs with: the real programs and files, the caller's `fetch`, clock and log, and the secret helpers.
 * @param context what the caller injects, or nothing for the real ones
 * @param context.fetch the fetch the plugin calls with, the real one when absent
 * @param context.sleep the wait the secret helpers use, the real one when absent
 * @param context.log where the plugin's lines go, the real log when absent
 * @param context.env the environment variables, `process.env` by default
 * @param context.home the home folder, the user's own by default
 */
export function messagingPluginDeps({ fetch: fetchImpl, sleep, log, env = process.env, home = homedir() }: MessagingContext = {}): PluginDeps {
  const base = realPluginDeps({ reviewing: gateHelpers(), env, stateDir: join(home, ".local", "state", "atomaut"), pick: "assigned" });
  return { ...base, fetch: fetchImpl ?? base.fetch, log: log ?? base.log, messaging: messagingHelpers(sleep) };
}

/** How a command builds the provider its configuration names: what `providers[config.provider]` was. */
export type ProviderFactory = (config: MessagingOn, context?: Readonly<{ fetch?: typeof fetch; log?: (line: string) => void }>) => Promise<MessagingProvider>;

/**
 * The providers the registry holds, keyed by name: each builds through its plugin. A command's default `providers`; a test replaces it. `announcements: false` is for a command that only
 * speaks to the chairman's chat (`chairman:reply`): it does not read the announcements channel's file, as it never did.
 * @param options the choices a caller makes
 * @param options.announcements whether the announcements channel's file is read, true by default
 */
export function pluginProviders({ announcements = true }: Readonly<{ announcements?: boolean }> = {}): Record<string, ProviderFactory> {
  return Object.fromEntries(knownProviders().map((name): [string, ProviderFactory] => [name, (config, context = {}) => messagingProvider(announcements ? config : { ...config, announcementsFile: null }, context)]));
}

/**
 * The provider for a configuration that is on, built by the plugin it names: the token, the chairman's chat id and, when `announcementsFile` is declared, the channel's are read HERE, at the
 * moment of building.
 * @param config the messaging settings the provider is built from
 * @param context what the caller injects, or nothing for the real ones
 */
export async function messagingProvider(config: MessagingOn, context: MessagingContext = {}): Promise<MessagingProvider> {
  return builtProvider(config.provider, pluginSettingsOf(config), context);
}
