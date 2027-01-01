import type { Place } from "../install.types.ts";
import type { StoreSettingsSeams } from "../store-settings/store-settings.types.ts";

/** What delivering Grafana's provisioning files runs through, for tests to replace. */
export type AlertRulesSeams = Omit<StoreSettingsSeams, "release"> & {
  /** The release's `grafana/provisioning` folder. */
  release: string;
};

/** Where the store is installed, and what a refresh runs through: each defaults to the live installation. */
export type RefreshAlertRulesOptions = Readonly<{ place?: Place; seams?: Partial<AlertRulesSeams> }>;

/** A provisioning file of the store that is not this release's: what is there, `null` for none, and what the release has. */
export type RuleFile = Readonly<{ path: string; installed: string | null; rendered: string }>;

/** What a provisioning file held before an update wrote it, `null` for no file. */
export type PreviousFile = Pick<RuleFile, "path" | "installed">;

/** One store whose provisioning files are delivered: what every `docker compose` call on it starts with, the note of an owed restart, the folder that replaced files are kept under and what it all runs through. */
export type AlertStore = Readonly<{ compose: readonly string[]; owed: string; directory: string; seams: AlertRulesSeams }>;
