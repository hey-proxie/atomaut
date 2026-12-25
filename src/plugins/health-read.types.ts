import type { Providers } from "../ticket-mode/providers/providers.types.ts";
import type { ProviderBlock } from "./concerns.ts";
import type { Failure } from "./health.types.ts";
import type { LoadResult } from "./loader.types.ts";
import type { PluginDeps as PluginDependencies } from "./manifest.types.ts";
import type { PluginCheck } from "./manifest.types.ts";
import type { Catalog } from "./manifest.types.ts";
import type { MessagingState } from "./view.types.ts";

export type HealthSources = Readonly<{
  catalog: Catalog;
  providers: Providers;
  /** The blocks to load: all of them, or the code host alone for a host file the reader refused. */
  blocks: readonly ProviderBlock[];
  deps: PluginDependencies;
  load: (providers: Providers, catalog: Catalog, options: Readonly<{ deps: PluginDependencies; blocks: readonly ProviderBlock[] }>) => Promise<LoadResult>;
  /** The project's `messaging` key, and the checks of the plugin it names. Absent: messaging is not read. */
  messaging?: Readonly<{ state: () => Promise<MessagingState>; checks: () => Promise<readonly PluginCheck[]> }>;
  version: string;
  /** How long one plugin's checks may run, all of them at once, before they are reported as not finished (the board's page: `CHECK_MS`). Absent: they run one after another, to the end. */
  limitMs?: number;
}>;

/**
 * How the board runs the checks out of its process: one plugin's by its name, and the messaging plugin's, which answers the plugin the project enables (null for none) with its checks:
 * the project's declaration is read there too.
 */
export type OutOfProcess = Readonly<{
  checkOf: (plugin: string) => Promise<readonly PluginCheck[]>;
  messagingOf: () => Promise<Readonly<{ provider: string | null; checks: readonly PluginCheck[] }>>;
}>;

/** A plugin whose checks are asked for, and how they are run. */
export type Target = Readonly<{ name: string; run: () => PluginCheck[] | readonly PluginCheck[] | Promise<readonly PluginCheck[]> }>;

/** What loading read: the plugins and the project's messaging key. Cheap: no plugin's checks have run. */
export type Loaded = Readonly<{ load: LoadResult; messaging: MessagingState }>;

/** What the checks found: each plugin's rows, by name, and why the messaging plugin's checks could not run, or null. */
export type Checked = Readonly<{ checks: Readonly<Record<string, readonly PluginCheck[]>>; messagingFailure: Failure | null }>;

export type MessagingChecked = Readonly<{ provider: string; checks: readonly PluginCheck[] }> | Readonly<{ failure: Failure }> | null;

/** A plugin's checks, run in its own process or here: the checks it lists, or a promise of them. */
export type CheckRun = () => PluginCheck[] | readonly PluginCheck[] | Promise<readonly PluginCheck[]>;

/** A task that makes a value, now or later. */
export type Task<T> = () => Promise<T>;

/** A thunk that makes a value, now or after a promise of it. */
export type Deferred<T> = () => T | Promise<T>;

/** Makes the messaging check of the host, which answers once it has run. */
export type MessagingCheck = () => Promise<MessagingChecked>;
