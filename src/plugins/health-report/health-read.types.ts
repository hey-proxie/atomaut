import type { Providers } from "../../ticket-mode/providers/providers.types.ts";
import type { LoadResult } from "../activation/loader.types.ts";
import type { ProviderBlock } from "../concerns.ts";
import type { MessagingState } from "../management/view.types.ts";
import type { Catalog } from "../manifest.types.ts";
import type { PluginDependencies } from "../manifest/dependencies.types.ts";
import type { PluginCheck } from "../manifest/doctor.types.ts";
import type { Failure } from "./health.types.ts";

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
  /** The host file's providers as it reads now, so a secret whose place changed during a run is read there too. Absent: `providers` alone. */
  providersNow?: () => Providers;
  /** Values to take out beside the stored ones: a secret being saved, which may be replaced again within one run. */
  alsoWithheld?: () => readonly string[];
  /** The platform and home folder the stored secrets are read for. Absent: this process's. */
  platform?: string;
  home?: string;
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

/** A check that did not finish in its time: the `name` its misses are counted under (a plugin's, or `messaging`), and the key of the `checks` that holds its late row, or null when its lateness is the `messagingFailure`. */
export type Late = Readonly<{ name: string; row: string | null }>;

/** What the checks found: each plugin's rows, by name, why the messaging plugin's checks could not run, or null, the checks that did not finish, and, for the account of them, why each plugin not read yet is not. */
export type Checked = Readonly<{ checks: Readonly<Record<string, readonly PluginCheck[]>>; messagingFailure: Failure | null; late: readonly Late[]; unread?: Readonly<Record<string, string>> }>;

export type MessagingChecked = Readonly<{ provider: string; checks: readonly PluginCheck[]; late?: true }> | Readonly<{ failure: Failure; late?: true }>;

/** One plugin's rows, and whether they are the row of checks that did not finish. */
export type PluginFound = Readonly<{ name: string; rows: readonly PluginCheck[]; isLate: boolean }>;

/** A plugin's checks, run in its own process or here: the checks it lists, or a promise of them. */
export type CheckRun = () => PluginCheck[] | readonly PluginCheck[] | Promise<readonly PluginCheck[]>;

/** A task that makes a value, now or later. */
export type Task<T> = () => Promise<T>;

/** A thunk that makes a value, now or after a promise of it. */
export type Deferred<T> = () => T | Promise<T>;

/** Makes the messaging check of the host, which answers once it has run. */
export type MessagingCheck = () => Promise<MessagingChecked | null>;

/** Rewrites a sentence, such as to take a secret's value out of it. */
export type ScrubText = (text: string) => string;
