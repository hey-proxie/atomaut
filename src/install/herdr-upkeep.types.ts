import type { InstalledPlugin, PluginEntries } from "./herdr/herdr-plugins.types.ts";
import type { PluginFailure } from "./herdr/herdr-status.types.ts";
import type { HerdrIntegration } from "./herdr-upkeep/integrations.ts";

/** One herdr integration as herdr reports it now: its name, whether it is current, outdated or missing, and the detail it printed. */
export type IntegrationState = Readonly<{ name: HerdrIntegration; state: "current" | "outdated" | "missing"; detail: string }>;

/** What upkeep did, as `update` logs it: a line for each change, and a line for each step that failed. `newFailures` counts the plugin steps that failed for the first time in this run (each also recorded in the status file): the update run that sees one exits 1, and a later run held on the same tag does not. */
export type HerdrUpkeep = Readonly<{ said: readonly string[]; failed: readonly string[]; newFailures: number }>;

/** The integrations as herdr reports them, or why `herdr integration status` could not be read. */
export type IntegrationRead = { states: IntegrationState[] } | { why: string };

/** The newest release tag of a plugin, or why it cannot be read. */
export type NewestTagResult = { tag: string } | { why: string };

/** A plugin's newest release tag as a record keeps it: the tag, or why it cannot be read. */
export type PluginNewestRead = { newest: string } | { why: string };

/** One plugin upkeep keeps current: its repository, its copies in plugins.json, and what the last run recorded as failing for it. */
export type PluginKeepRequest = Readonly<{ repo: string; found: PluginEntries; earlier: PluginFailure | undefined }>;

/** One plugin whose upkeep runs at a release tag: its repository, its copies in plugins.json, the last run's failure for it, and the newest tag. */
export type PluginUpkeepRequest = Readonly<{ repo: string; found: PluginEntries; earlier: PluginFailure | undefined; tag: string }>;

/** The standing of one plugin: whether it is behind the newest tag, the builds missing from it, the stale copies that stand, and the last run's failure. */
export type PluginStanding = { isBehind: boolean; missing: readonly string[]; stale: readonly InstalledPlugin[]; earlier: PluginFailure | undefined };

/** Reads the release tags of a GitHub repository (`owner/repo`), and throws when git fails. */
export type RemoteTagsReader = (repository: string) => string;

/** A plugin entry in plugins.json, as the tests read it by its id. */
export type PluginIdentity = { plugin_id: string };
