import type { Change, EditFile } from "../ticket-mode/settings-view/settings-edit.types.ts";
import type { BlockReport } from "../ticket-mode/providers/setting-reads.types.ts";
import type { Providers } from "../ticket-mode/providers/providers.types.ts";
import type { PluginSettings } from "./manifest.types.ts";
import type { CatalogPlugin } from "./manifest.types.ts";
import type { Catalog } from "./manifest.types.ts";
import type { MessagingState } from "./view.types.ts";

/**
 * What the command would do: the keys to write (in `file`, the host file unless it says `project.json`), and the sentence that says what it did. No changes is a command that found
 * nothing to do, and says so. `leaves` is the plugin the change switches off while it is still the enabled one, with the settings it has: the CLI releases it first. `ownTerminal` is
 * the `terminal` setting a switch drops when its address names the machine of the plugin it leaves.
 * Plans are pure: they write and read nothing. The reader has the last word, so a plan it refuses is never written, and a rule a plan states is only the kinder way to say one the reader keeps anyway.
 */
export type Plan = Readonly<{
  changes: readonly Change[];
  said: string;
  file?: EditFile;
  leaves?: Readonly<{ plugin: CatalogPlugin; settings: PluginSettings }>;
  ownTerminal?: Readonly<{ key: string; address: string }>;
}>;

export type PlanContext = Readonly<{ providers: Providers; catalog: Catalog; messaging: MessagingState }>;

/** Where a concern's settings are: the file, and the key of the block (`tickets.providers.<block>`, `messaging` or `tickets.messaging`). */
export type Place = Readonly<{ file: EditFile; block: string }>;

export type Target = Readonly<{ plugin: CatalogPlugin; place: Place; report: BlockReport }>;

/** The settings the page's install was given, by name, each a text the person confirmed. They are written with the block, and win over a kept setting of the same name. */
export type GivenSettings = Readonly<Record<string, string>>;

/** Makes a plan when it is asked for, so that a plan is only worked out for the one that is used. */
export type PlanMaker = () => Plan;

/** The options of installing a plugin: the settings it is given, whether they replace the old ones, and the settings given at install. */
export type InstallOptions = Readonly<{ sets: readonly string[]; replace: boolean; given?: GivenSettings }>;

/** What an install replaces: the plugin it replaces, and the settings it drops. */
export type ReplacementOf = Readonly<{ replaced: string; dropped: readonly string[] }>;

/** The inputs of the sentence that says a plugin is uninstalled: its name, the place it was, the plugin that takes over, and the settings kept. */
export type UninstalledSaid = { name: string; target: Target; fallback: string; kept: [string, unknown][] };

/** The options of changing a plugin's settings: the ones set, the ones unset. */
export type ConfigOptions = Readonly<{ sets: readonly string[]; unsets: readonly string[] }>;
