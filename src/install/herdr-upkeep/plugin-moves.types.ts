/**
 * Types of `plugin-moves.ts`: a plugin's step, the move it makes, and the arguments of the steps that settle it.
 * @module
 */
import type { InstallStep } from "../herdr/herdr-plugin-step.types.ts";
import type { InstalledPlugin, PluginEntries } from "../herdr/herdr-plugins.types.ts";
import type { PluginFailure } from "../herdr/herdr-status.types.ts";
import type { RunResult } from "../service.ts";
import type { HerdrUpkeepDependencies, Lines, PluginReinstallDependencies } from "./upkeep-seams.types.ts";

/** What moving a plugin left: its copies in `plugins.json` and the tag it moved to, or the failure of the step that did not take. */
export type Moved = Readonly<{ entries: PluginEntries; movedTo: string | null }> | Readonly<{ failure: PluginFailure | undefined }>;

/** One plugin step: the plugin, the release tag it is for, and what the last run recorded as failing for that tag. */
export type Step = Readonly<{ repo: string; tag: string; earlier: PluginFailure | undefined }>;

/** A move: to `tag` from `before`, or a reinstall at `tag` when `missing` names the build folders that are gone. */
export type Move = Step & Readonly<{ before: InstalledPlugin; missing: readonly string[] }>;

/** A stale copy `old` of a plugin step's plugin. */
export type StaleCopy = Step & Readonly<{ old: InstalledPlugin }>;

/** The result of an uninstall of a stale copy: the herdr call and what it answered. */
export type Removal = Readonly<{ removed: RunResult }>;

/** The arguments of `installOutcome`: the move, the install step that ran, and what herdr answered to it. */
export type InstallOutcomeArguments = Readonly<{ move: Move; step: Pick<InstallStep, "command" | "speaker" | "folder">; installed: RunResult }>;

/** The arguments of `recordFailure`: what stamps the failure, what the run says, the failed step, its line and the last run's record. */
export type RecordFailureArguments = Readonly<{ deps: Pick<HerdrUpkeepDependencies, "now">; lines: Lines; failure: Omit<PluginFailure, "at">; line: string; earlier: PluginFailure | undefined }>;

/** The arguments of `settlePlugin`: what upkeep runs, what the run says, the plugin's step, and how it moved. */
export type SettleArguments = Readonly<{ deps: PluginReinstallDependencies; lines: Lines; step: Step; moved: { entries: PluginEntries; movedTo: string | null } }>;

/** Whether the terminal runs the current copy, and the failure recorded when it does not. */
export type TerminalCheck = { runsCurrent: boolean; failure?: PluginFailure };

/** The arguments of `terminalRunsCurrent`: what upkeep runs, what the run says, the web UI's step, where it moved, and whether stale copies are left. */
export type TerminalArguments = Readonly<{ deps: PluginReinstallDependencies; lines: Lines; step: Step; movedTo: string | null; staleLeft: boolean }>;

/** The arguments of `removeStale`: what upkeep runs, what the run says, the step, and the stale copies to uninstall. */
export type RemoveStaleArguments = Readonly<{ deps: PluginReinstallDependencies; lines: Lines; step: Step; stale: readonly InstalledPlugin[] }>;
