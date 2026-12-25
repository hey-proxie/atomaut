/**
 * Moves one installed plugin to its release tag, and settles what the move leaves: the terminal restarted onto the copy it runs, the stale copies removed, and each step that failed recorded for the next run.
 */
import { isReleaseTag } from "../../lib/release-tag.ts";
import { installStep, isInstallTried, PLUGIN_INSTALL_ACTION } from "../herdr/herdr-plugin-step.ts";
import type { InstallStep } from "../herdr/herdr-plugin-step.types.ts";
import { pluginEntries } from "../herdr/herdr-plugins.ts";
import type { InstalledPlugin, PluginEntries } from "../herdr/herdr-plugins.types.ts";
import type { PluginFailure } from "../herdr/herdr-status.ts";
import type { RunResult } from "../service.ts";
import { TERMINAL_PLUGIN } from "../terminal.ts";
import { missingPluginBuild, type PluginFiles } from "../terminal-holder/terminal-release.ts";
import type { HerdrUpkeepDeps, Lines, PluginReinstallDeps } from "./upkeep-seams.ts";

/** The command a terminal that did not restart onto a moved plugin is recorded with: what a person would run, and what the next upkeep run does again. */
const TERMINAL_START_COMMAND = "atomaut start terminal";

/**
 * The command that removes a stale copy of a plugin, by the manifest id herdr keys it by.
 * @param pluginId the manifest id herdr keys the copy by
 */
export const pluginUninstallCommand = (pluginId: string): string => `herdr plugin uninstall ${pluginId}`;

/** What `plugin` lacks to run, asked of `files` (A11-500): nothing when it has a release or a build, or its root is not known, since there is nowhere to look. */
export const missingBuild = (plugin: InstalledPlugin, files: PluginFiles): readonly string[] =>
  plugin.root === null ? [] : missingPluginBuild(plugin.root, files);

/** How the `missing` build folders are said. With neither folder, the plugin has neither layout, and the line names both. */
export const describeMissing = (missing: readonly string[]): string =>
  missing.length > 1 ? "no prebuilt release (.ovis/server/bin) and no node_modules/dist" : missing.map((folder) => `no ${folder}`).join("");

type Moved = Readonly<{ entries: PluginEntries; movedTo: string | null }> | Readonly<{ failure: PluginFailure | undefined }>;

/**
 * What herdr printed, as an error line says it.
 * @param result what herdr printed
 */
const herdrSaid = (result: RunResult): string => `herdr said:\n${herdrOutput(result)}`;

/**
 * herdr's own words for a step: stdout then stderr, trimmed, the last 20 lines and at most 2,000 characters, so a build error shows and a log is not flooded.
 * @param result what herdr printed for the step
 */
export function herdrOutput(result: RunResult): string {
  const text = [result.stdout, result.stderr].map((part) => part.trim()).filter((part) => part !== "").join("\n");
  return text.split("\n").slice(-20).join("\n").slice(-2000) || `exit ${result.status}`;
}

/** One plugin step: the plugin, the release tag it is for, and what the last run recorded as failing for that tag. */
type Step = Readonly<{ repo: string; tag: string; earlier: PluginFailure | undefined }>;

/** A move: to `tag` from `before`, or a reinstall at `tag` when `missing` names the build folders that are gone. */
type Move = Step & Readonly<{ before: InstalledPlugin; missing: readonly string[] }>;

/** Whether `move` reinstalls the release the plugin is on, because its build is gone. */
const isReinstall = (move: Move): boolean => move.before.ref === move.tag && move.missing.length > 0;

/** How a line about `move` starts: where the plugin is, or which build folders its release lacks. */
const leadOf = (move: Move): string =>
  isReinstall(move) ? `the herdr plugin ${move.repo} at ${move.tag} has ${describeMissing(move.missing)}` : `the herdr plugin ${move.repo} is at ${describeInstalled(move.before)}`;

/**
 * Where an installed plugin is, as a person reads it: its release tag, else the commit it was pinned to (`@35bf28fa`).
 * @param plugin the installed plugin
 */
export function describeInstalled(plugin: InstalledPlugin): string {
  if (plugin.ref !== null && isReleaseTag(plugin.ref)) return plugin.ref;
  if (plugin.commit !== null) return `@${plugin.commit.slice(0, 8)}`;
  return plugin.ref ?? "its default branch";
}

/** Installs the plugin `move` names at its tag through `deps`, with bun leading PATH, and reads it back from plugins.json and its folder; says what happened in `lines`. */
export function movePlugin(deps: PluginReinstallDeps, lines: Lines, move: Move): Moved {
  const { repo, tag } = move;
  const { command, run, speaker, folder } = installStep(deps, { repo, tag, repairRoot: isReinstall(move) ? move.before.root : null });
  if (isInstallTried(move.earlier, command, tag)) return { failure: move.earlier };
  const bunDir = deps.bunDir();
  if (bunDir === null) return noBunMove(lines, move);
  const installed = run({ PATH: `${bunDir}:${deps.path}` });
  return installOutcome(deps, lines, { move, step: { command, speaker, folder }, installed });
}

function noBunMove(lines: Lines, move: Move): Moved {
  lines.failed.push(`${leadOf(move)}${isReinstall(move) ? "" : `, and ${move.tag} is out`}; it builds with bun, which this machine has none of in ~/.bun/bin or on PATH. Run \`atomaut onboard\`, which installs bun`);
  return { failure: undefined };
}

function installOutcome(deps: PluginReinstallDeps, lines: Lines, { move, step, installed }: Readonly<{ move: Move; step: Pick<InstallStep, "command" | "speaker" | "folder">; installed: RunResult }>): Moved {
  const { repo, tag } = move;
  const failed = (line: string): Moved => ({ failure: recordFailure({ deps, lines, failure: { command: step.command, tag, output: herdrOutput(installed) }, line: `${line}; ${step.speaker} said:\n${herdrOutput(installed)}`, earlier: move.earlier }) });
  if (installed.status !== 0) return failed(`${leadOf(move)} and \`${step.command}\`${step.folder} failed (exit ${installed.status})`);
  const entries = pluginEntries(deps.pluginsJson(), repo);
  if (entries === null || entries.current.ref !== tag) return failed(`\`${step.command}\`${step.folder} ran, but herdr's plugins.json does not list ${repo} at ${tag}`);
  const still = missingBuild(entries.current, deps);
  if (still.length > 0) return failed(`\`${step.command}\`${step.folder} ran, but the herdr plugin ${repo} at ${tag} still has ${describeMissing(still)} in ${entries.current.root}`);
  lines.said.push(takenLine(move, step.command));
  return { entries, movedTo: tag };
}

/** What is said once `move`, made by `command`, has taken. */
function takenLine(move: Move, command: string): string {
  const { repo, tag, before } = move;
  if (command === PLUGIN_INSTALL_ACTION) return `rebuilt the herdr plugin ${repo} at ${tag} with its install action`;
  return isReinstall(move) ? `reinstalled the herdr plugin ${repo} at ${tag}, since it had ${describeMissing(move.missing)}` : `moved the herdr plugin ${repo} from ${describeInstalled(before)} to ${tag}`;
}

/**
 * Records `failure`, a plugin step that failed: said with `line` in `lines` and counted as new, stamped with `deps.now`, unless `earlier`, the last run's record, is the same step failing for the same tag. That
 * repeat is the retry of an earlier failure (A11-500): it keeps the first record and adds no line, so a step that keeps failing is said once.
 * @param args the failure to record and what it is recorded against
 * @param args.deps what stamps the failure
 * @param args.lines what the run says
 * @param args.failure the step that failed, without its time
 * @param args.line the line that says it
 * @param args.earlier the last run's record
 */
function recordFailure(args: Readonly<{ deps: Pick<HerdrUpkeepDeps, "now">; lines: Lines; failure: Omit<PluginFailure, "at">; line: string; earlier: PluginFailure | undefined }>): PluginFailure {
  const { deps, lines, failure, line, earlier } = args;
  if (earlier?.tag === failure.tag && earlier.command === failure.command) return earlier;
  lines.failed.push(line);
  lines.newlyFailed.push(line);
  return { ...failure, at: new Date(deps.now()).toISOString() };
}

/**
 * Makes the terminal run the current copy of the web UI, then removes the stale copies. A retried uninstall follows a restart that took in the run that recorded it, so the terminal is not restarted again every
 * run the uninstall keeps failing. Other plugins have no service to restart.
 * @param args what upkeep runs, the run's lines, the plugin's step and the plugin now
 * @param args.deps what upkeep runs
 * @param args.lines what the run says
 * @param args.step the plugin, its tag and the last run's record
 * @param args.moved the plugin now
 * @param args.moved.entries its copies in plugins.json
 * @param args.moved.movedTo the tag it moved to in this run, or null when it did not move
 * @returns the failure, if any, of a restart that was refused or the first uninstall that did not take
 */
export function settlePlugin(args: Readonly<{ deps: PluginReinstallDeps; lines: Lines; step: Step; moved: { entries: PluginEntries; movedTo: string | null } }>): PluginFailure | undefined {
  const { deps, lines, step, moved } = args;
  const { entries, movedTo } = moved;
  const restarted = movedTo === null && uninstallOwed(step.earlier) && step.earlier?.tag === step.tag;
  if (step.repo === TERMINAL_PLUGIN && !restarted) {
    const terminal = terminalRunsCurrent({ deps, lines, step, movedTo, staleLeft: entries.stale.length > 0 });
    if (!terminal.runsCurrent) return terminal.failure;
  }
  return removeStale({ deps, lines, step, stale: entries.stale });
}

/**
 * Whether no terminal unit can still name the old copy: the service restarted onto the current one, or none is registered. A STOPPED unit keeps the old `plugin_root` and a service manager may start it
 * again, so the stale copies stay (quietly: `doctor` warns, and `atomaut start terminal` writes the unit again). A refusal is said and recorded, and leaves them too; the next run restarts the terminal
 * again, stopped or running, since a refused restart may have left it stopped (A11-500).
 * @param args the web UI's step and the terminal's state
 * @param args.deps what upkeep runs
 * @param args.lines what the run says
 * @param args.step the web UI's tag, and the last run's record
 * @param args.movedTo the tag it moved to in this run, or null when it did not move
 * @param args.staleLeft whether stale copies are left
 */
function terminalRunsCurrent(args: Readonly<{ deps: PluginReinstallDeps; lines: Lines; step: Step; movedTo: string | null; staleLeft: boolean }>): { runsCurrent: boolean; failure?: PluginFailure } {
  const { deps, lines, step: { tag, earlier }, movedTo, staleLeft } = args;
  const state = deps.terminalState();
  if (state === "not-registered") return { runsCurrent: true };
  if (state !== "running" && !restartOwed(earlier)) return { runsCurrent: false };
  const refused = restartTerminal(deps, lines, tag);
  if (refused === null) return { runsCurrent: true };
  const lead = movedTo === null ? `the herdr web ui is at ${tag}, but` : "the herdr web ui moved, but";
  const line = `${lead} the terminal service did not restart: ${refused}.${staleLeft ? " The old copy stays until it does." : ""} Run \`${TERMINAL_START_COMMAND}\``;
  return { runsCurrent: false, failure: recordFailure({ deps, lines, failure: { command: TERMINAL_START_COMMAND, tag, output: refused }, line, earlier }) };
}

/**
 * Uninstalls each stale copy of a plugin.
 * @param args the plugin's stale copies and the step they are removed in
 * @param args.deps what upkeep runs
 * @param args.lines what the run says
 * @param args.step the plugin, its tag and the last run's record
 * @param args.stale the copies to uninstall
 * @returns the failure of the first uninstall that did not take
 */
function removeStale(args: Readonly<{ deps: PluginReinstallDeps; lines: Lines; step: Step; stale: readonly InstalledPlugin[] }>): PluginFailure | undefined {
  const { deps, lines, step, stale } = args;
  for (const old of stale) {
    const failure = removeCopy(deps, lines, { ...step, old });
    if (failure !== undefined) return failure;
  }
  return undefined;
}

/** A stale copy `old` of a plugin step's plugin. */
type StaleCopy = Step & Readonly<{ old: InstalledPlugin }>;

function removeCopy(deps: PluginReinstallDeps, lines: Lines, copy: StaleCopy): PluginFailure | undefined {
  const { repo, tag, old } = copy;
  const removed = deps.herdr(["plugin", "uninstall", old.pluginId]);
  const stillListed = pluginEntries(deps.pluginsJson(), repo)?.stale.some((entry) => entry.pluginId === old.pluginId) ?? false;
  if (removed.status !== 0 || stillListed) return recordStaleLeft(deps, lines, { ...copy, removed });
  lines.said.push(`removed the stale herdr plugin ${old.pluginId}, which ${tag} replaced`);
  return undefined;
}

function recordStaleLeft(deps: PluginReinstallDeps, lines: Lines, left: StaleCopy & Readonly<{ removed: RunResult }>): PluginFailure {
  const { repo, tag, earlier, old, removed } = left;
  const command = pluginUninstallCommand(old.pluginId);
  const what = removed.status === 0 ? `\`${command}\` ran, but herdr's plugins.json still lists ${old.pluginId}` : `\`${command}\` failed (exit ${removed.status})`;
  const line = `the herdr plugin ${repo} is at ${tag}, but its stale copy ${old.pluginId} stays: ${what}; ${herdrSaid(removed)}`;
  return recordFailure({ deps, lines, failure: { command, tag, output: herdrOutput(removed) }, line, earlier });
}

/**
 * Restarts the terminal service, which runs the web UI's code, so it runs the current copy at `tag`, and says so in `lines`; `deps` restarts it.
 * @returns why the service manager refused, or null when it restarted
 */
function restartTerminal(deps: PluginReinstallDeps, lines: Lines, tag: string): string | null {
  const refused = restartOrWhy(deps);
  if (refused === null) lines.said.push(`restarted the terminal service so it runs herdr web ui ${tag}`);
  return refused;
}

function restartOrWhy(deps: PluginReinstallDeps): string | null {
  try {
    deps.restartTerminal();
    return null;
  } catch (err) {
    return String((err as Error).message).split("\n")[0];
  }
}

/** Whether `earlier`, the last run's record, is a terminal that did not restart onto the current copy: this run restarts it again, whichever tag the record names. */
export const restartOwed = (earlier: PluginFailure | undefined): boolean => earlier?.command === TERMINAL_START_COMMAND;

/** Whether `earlier`, the last run's record, is an uninstall of a stale copy that did not take: the terminal restarted onto the current copy before it. */
const uninstallOwed = (earlier: PluginFailure | undefined): boolean => earlier?.command.startsWith(pluginUninstallCommand("")) === true;
