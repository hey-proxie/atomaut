// @ts-check
// module: keep herdr's side of an install current -- its claude, codex and (where opencode is) opencode integrations, and the herdr plugins atomaut installed (A11-184)
//
// HERDR'S INTEGRATIONS ARE HOW IT KNOWS AN AGENT'S STATE (working, done, blocked) AND RESUMES ITS SESSION AFTER A RESTART, and the board reads agent status from herdr. They are versioned by
// herdr, so a herdr upgrade leaves them `outdated (v8 < v10)` until `herdr integration install <name>` runs again; nothing did, until this module. Likewise `devswha/herdr-web-ui` was
// installed with no `--ref`, which pinned a commit of its default branch, and nothing moved it afterwards.
//
// ONE MODULE, THREE CALLERS: `onboard` installs the integrations and the web UI at its newest release tag; `update` runs `herdrUpkeep` at the end of every run, beside the plugin upkeep; `doctor`
// reads the same parsers and the status file `herdrUpkeep` writes. PURE over injected seams, as `terminal.ts` and `plugin-install.ts` are: no test runs `herdr`, `git ls-remote` or the network.
//
// A PLUGIN IS FOUND IN `plugins.json` BY ITS SOURCE REPOSITORY, never by its manifest id (`herdr-plugins.ts`, A11-287): at v0.4.16 the web UI renamed its id, herdr added a second entry beside the old one, and
// a reader that took the first match read the old copy for ever. Of the copies of one repository the newest release is current; the others are STALE, and upkeep removes them once the terminal service
// runs the current one. A step that does not take is said ONCE and recorded for `doctor`; a restart or an uninstall is tried again each run (A11-500), an install not at that tag (HEY-78), and a
// plugin that cannot run is repaired (A11-469). `keepPlugin` says how. A step that takes, a newer tag, or a hand fix ends the record.
//
// A PLUGIN MOVES ONLY TO A RELEASE TAG (`vX.Y.Z`, `release-tag.ts`), never to a branch, so a broken upstream `main` is never pulled; a remote with no release tag is a refusal, not a fall-back.
// Only a plugin on `HERDR_PLUGINS` is touched: one a person installed into herdr by hand is theirs. A herdr UPGRADE is a person's step: restarting herdr ends every live pane (ADR 0004), so
// this module only reports the newest version for `doctor` to warn about, and never runs `herdr update`.
import { execFileSync } from "node:child_process";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { chooseReleaseTag, compareReleaseTags, isReleaseTag, LATEST } from "../lib/release-tag.ts";
import { fetchHerdrNewest, firstLine, herdrBehind, herdrVersionOf, runHerdr, type HerdrNewest, type HerdrRun, type PluginActionRun } from "./herdr-program.ts";
import { installedPlugin, pluginEntries, type InstalledPlugin, type PluginEntries } from "./herdr-plugins.ts";
import type { RunResult, ServiceState } from "./service.ts";
import { TERMINAL_PLUGIN } from "./terminal.ts";
import { installStep, installTried, PLUGIN_INSTALL_ACTION } from "./herdr-plugin-step.ts";
import { missingPluginBuild, type PluginFiles } from "./terminal-release.ts";
import { type HerdrStatus, type HerdrStatusFile, type PluginFailure, type PluginRecord, unknownToHerdr } from "./herdr-status.ts";

/** The herdr integrations atomaut needs: the agents it runs (`opencode` since 2026-12-06, when a row could first name it; herdr 0.9.3 lists it `current (v13)`). */
export const HERDR_INTEGRATIONS = ["claude", "codex", "opencode"] as const;
export type HerdrIntegration = (typeof HERDR_INTEGRATIONS)[number];

/** The herdr plugins atomaut installs and keeps current (today only the web terminal). Each builds with bun, so a move runs with bun's directory leading `PATH`. */
export const HERDR_PLUGINS: readonly string[] = [TERMINAL_PLUGIN];

/** The command a terminal that did not restart onto a moved plugin is recorded with: what a person would run, and what the next upkeep run does again. */
const TERMINAL_START_COMMAND = "atomaut start terminal";

/** The command that installs (or reinstalls) one integration: what a failure and a failing doctor row name. */
export const integrationInstallCommand = (name: HerdrIntegration): string => `herdr integration install ${name}`;

export { isInstallCommand, PLUGIN_INSTALL_ACTION, pluginInstallCommand } from "./herdr-plugin-step.ts";

/** The command that removes a stale copy of a plugin, by the manifest id herdr keys it by. */
export const pluginUninstallCommand = (pluginId: string): string => `herdr plugin uninstall ${pluginId}`;

/** What `plugin` lacks to run, asked of `files` (A11-500): nothing when it has a release or a build, or its root is not known, since there is nowhere to look. */
export const missingBuild = (plugin: InstalledPlugin, files: PluginFiles): readonly string[] =>
  plugin.root === null ? [] : missingPluginBuild(plugin.root, files);

/** How the `missing` build folders are said. With neither folder, the plugin has neither layout, and the line names both. */
export const describeMissing = (missing: readonly string[]): string =>
  missing.length > 1 ? "no prebuilt release (.ovis/server/bin) and no node_modules/dist" : missing.map((folder) => `no ${folder}`).join("");

// ---- integrations ----

export type IntegrationState = Readonly<{ name: HerdrIntegration; state: "current" | "outdated" | "missing"; detail: string }>;

// ---- plugins ----

export { installedPlugin, pluginEntries, type InstalledPlugin, type PluginEntries };

/** Whether the plugin is behind `newest`: it is not on a release tag at all (a commit, a branch, none), or on an older one. */
export const isBehind = (plugin: InstalledPlugin, newest: string): boolean => plugin.ref === null || !isReleaseTag(plugin.ref) || compareReleaseTags(plugin.ref, newest) < 0;

/** The newest release tag in the text of `git ls-remote --tags`, or null when it names none. A pre-release, a branch and a moving name are never chosen. */
export const newestReleaseTag = (lsRemote: string): string | null =>
  chooseReleaseTag([...lsRemote.matchAll(/\srefs\/tags\/(\S+?)(?:\^\{\})?$/gm)].map((match) => match[1]), LATEST);

/** `git ls-remote --tags` of a GitHub repository as the update runs git: sandboxed, and bounded in time. THROWS when git fails. */
export const gitRemoteTags = (repo: string): string =>
  execFileSync("git", ["ls-remote", "--tags", `https://github.com/${repo}`], { encoding: "utf8", env: sandboxGitEnv(), timeout: 60_000, stdio: ["ignore", "pipe", "pipe"] });

// ---- herdr itself ----

export { fetchHerdrNewest, herdrBehind, herdrVersionOf, runHerdr, type HerdrNewest, type HerdrRun };

// ---- the status file doctor reads ----

export { herdrStatusPath, readHerdrStatus, writeHerdrStatus, type HerdrStatus, type HerdrStatusFile, type PluginFailure, type PluginRecord } from "./herdr-status.ts";

// ---- auto-update's upkeep ----

export type HerdrUpkeepDeps = Readonly<{
  herdr: HerdrRun;
  /** The integrations this host wants: no other is installed. */
  integrations: () => readonly HerdrIntegration[];
  /** The text of herdr's `plugins.json`, or null. */
  pluginsJson: () => string | null;
  /** `git ls-remote --tags` of a GitHub repository (`owner/repo`); throws when git fails. */
  remoteTags: (repo: string) => string;
  /** The directory of the `bun` this machine has (`~/.bun/bin` or on PATH), or null: a plugin's build runs `bun install`. */
  bunDir: () => string | null;
  /** The PATH a plugin's build would otherwise run with. */
  path: string;
  /** Whether a path exists: a plugin's root is looked in for its release, the folders its build leaves and its install step. */
  exists: (path: string) => boolean;
  /** The real path of a path, which says what a plugin's `bin` link names; the default is this machine's. */
  realpath?: PluginFiles["realpath"];
  /** Run a plugin's own step in its folder: the repair of a plugin that has one. */
  pluginAction: PluginActionRun;
  /** The status file the last run wrote: what keeps a failed step's retry quiet when it fails the same way, and what says a terminal restart is owed. */
  lastStatus: () => HerdrStatusFile;
  terminalState: () => ServiceState;
  /** Write the terminal's unit again and restart it, so it runs the `plugin_root` now in `plugins.json`. Throws when the service manager refuses. */
  restartTerminal: () => void;
  /** herdr's newest version, read before the run. */
  newestHerdr: HerdrNewest;
  writeStatus: (status: HerdrStatus) => void;
  now: () => number;
}>;

/** What reinstalling one plugin needs: upkeep's seams but those that read and write the status file. */
export type PluginReinstallDeps = Omit<HerdrUpkeepDeps, "integrations" | "lastStatus" | "newestHerdr" | "writeStatus">;

/** What upkeep did, as `update` logs it: a line for each change, and a line for each step that failed. `newFailures` counts the plugin steps that failed for the first time in this run (each also recorded in the status file): the update run that sees one exits 1, and a later run held on the same tag does not. */
export type HerdrUpkeep = Readonly<{ said: readonly string[]; failed: readonly string[]; newFailures: number }>;

/** What a run says as it goes: `newlyFailed` holds the lines of `failed` that are plugin steps failing for the first time in this run. */
type Lines = { said: string[]; failed: string[]; newlyFailed: string[] };
/** What upkeep did, from what the run said in `lines`: its new failures counted. */
const upkeepOf = (lines: Lines): HerdrUpkeep => ({ said: lines.said, failed: lines.failed, newFailures: lines.newlyFailed.length });

/**
 * Called at the end of every `update`. Re-installs each integration this host wants when herdr says it is outdated or missing, moves each installed plugin of `HERDR_PLUGINS` to its newest
 * release tag, restarts the TERMINAL service when the web UI moved or was reinstalled (only if it was running, or a refused restart is owed), and records the newest versions for `doctor`. herdr itself and the instance are never
 * restarted. Never throws. Says nothing when there is nothing to change, so a quiet ten-minute run adds no line to the log, and nothing at all on a machine where herdr cannot start.
 */
export function herdrUpkeep(deps: HerdrUpkeepDeps): HerdrUpkeep {
  const lines: Lines = { said: [], failed: [], newlyFailed: [] };
  keepUnlessStopped(deps, lines);
  return upkeepOf(lines);
}

function keepUnlessStopped(deps: HerdrUpkeepDeps, lines: Lines): void {
  try {
    // A machine whose herdr cannot start (it is not installed here) has nothing to keep current: `doctor` fails its `herdr` row, and a line in the log every ten minutes would add nothing.
    if (deps.herdr(["--version"]).status !== null) keepCurrent(deps, lines);
  } catch (err) {
    lines.failed.push(`herdr upkeep stopped: ${String((err as Error).message).split("\n")[0]}`);
  }
}

function keepCurrent(deps: HerdrUpkeepDeps, lines: Lines): void {
  keepIntegrations(deps, lines);
  const plugins = keepPlugins(deps, lines);
  recordStatus(deps, lines, plugins);
}

function keepIntegrations(deps: HerdrUpkeepDeps, lines: Lines): void {
  const read = integrationsNow(deps);
  if ("why" in read) {
    lines.failed.push(`could not read \`herdr integration status\` (${read.why}), so herdr's integrations were not checked`);
    return;
  }
  for (const before of read.states.filter((state) => deps.integrations().includes(state.name) && state.state !== "current" && !unknownToHerdr(state))) reinstallIntegration(deps, lines, before);
}

/** The integrations as herdr says them now, or why `herdr integration status` could not be read. */
function integrationsNow(deps: HerdrUpkeepDeps): { states: IntegrationState[] } | { why: string } {
  const status = deps.herdr(["integration", "status"]);
  return status.status === 0 ? { states: integrationStates(status.stdout) } : { why: firstLine(status) };
}

/**
 * The state of each of `HERDR_INTEGRATIONS` in the text of `herdr integration status`, which prints one line per agent: `claude: current (v10) (<path>)`, `claude: outdated (v8 < v10)`,
 * `pi: not installed (<path>)`. A name with no line, or a line that is neither current nor outdated, is MISSING: an install is idempotent, so what is not known to be current is installed.
 */
export function integrationStates(statusText: string): IntegrationState[] {
  const said = new Map<string, string>();
  for (const line of statusText.split("\n")) {
    const match = /^([a-z0-9-]+):\s*(.*)$/.exec(line.trim());
    if (match !== null) said.set(match[1], match[2]);
  }
  return HERDR_INTEGRATIONS.map((name) => stateOf(name, said.get(name)));
}

function stateOf(name: HerdrIntegration, said: string | undefined): IntegrationState {
  const match = said === undefined ? null : /^(current|outdated)\b(?:\s*(\([^)]*\)))?/.exec(said);
  if (match === null) return { name, state: "missing", detail: said === undefined ? "not listed by herdr" : said.replace(/\s*\(\/[^)]*\)$/, "") || "no state given" };
  const state = match[1] as "current" | "outdated";
  return { name, state, detail: match[2] === undefined ? state : `${state} ${match[2]}` };
}

function reinstallIntegration(deps: HerdrUpkeepDeps, lines: Lines, before: IntegrationState): void {
  const command = integrationInstallCommand(before.name);
  const installed = deps.herdr(["integration", "install", before.name]);
  if (installed.status !== 0) {
    lines.failed.push(`herdr's ${before.name} integration is ${before.detail}, and \`${command}\` failed: ${firstLine(installed)}`);
    return;
  }
  const read = integrationsNow(deps);
  const after = "states" in read ? read.states.find(({ name }) => name === before.name) : undefined;
  if (after?.state !== "current") {
    lines.failed.push(`\`${command}\` ran, but herdr's ${before.name} integration is still ${after?.detail ?? "not readable"}`);
    return;
  }
  lines.said.push(`reinstalled herdr's ${before.name} integration (it was ${before.detail}; now ${after.detail})`);
}

/** Keeps each installed plugin of `HERDR_PLUGINS` current, and returns what to record of each. */
function keepPlugins(deps: HerdrUpkeepDeps, lines: Lines): PluginRecord[] {
  const last = deps.lastStatus();
  const records: PluginRecord[] = [];
  for (const repo of HERDR_PLUGINS) {
    const found = pluginEntries(deps.pluginsJson(), repo);
    if (found !== null) records.push(keepPlugin(deps, lines, { repo, found, earlier: earlierFailure(last, repo) }));
  }
  return records;
}

/** What the `last` run recorded as failing for `repo`, if anything. */
const earlierFailure = (last: HerdrStatusFile, repo: string): PluginFailure | undefined => (last.kind === "status" ? last.status.plugins.find((entry) => entry.repo === repo)?.failed : undefined);

/** A record that keeps `failed` when there is one. */
const recordOf = (repo: string, known: { newest: string } | { why: string }, failed: PluginFailure | undefined): PluginRecord => ({ repo, ...known, ...(failed === undefined ? {} : { failed }) });

/**
 * One plugin: move it to the newest release tag when it is behind, or repair it where it is when it cannot run (A11-469: a root with no release, and no `node_modules` or no `dist`, whatever release
 * plugins.json says), make the terminal run it, then remove the stale copies a renamed id left. A failed step is recorded for its tag and said once. A restart or an uninstall is TRIED AGAIN by the next run,
 * which says nothing when it fails the same way (A11-500). An install that failed at a tag is not run again at that tag (HEY-78, `installTried`). plugins.json showing the plugin current and built, with no
 * stale copy and no restart owed, ends the record, as does a newer tag. A tag that cannot be read keeps the record whole.
 * @param deps what upkeep runs
 * @param lines what the run says
 * @param plugin the repository, its copies in plugins.json, and what the last run recorded as failing for it
 */
function keepPlugin(deps: HerdrUpkeepDeps, lines: Lines, plugin: Readonly<{ repo: string; found: PluginEntries; earlier: PluginFailure | undefined }>): PluginRecord {
  const { repo, found, earlier } = plugin;
  const newest = newestTagOrWhy(repo, deps.remoteTags);
  if ("why" in newest) {
    lines.failed.push(`${newest.why}, so the herdr plugin ${repo} stays at ${describeInstalled(found.current)}`);
    return recordOf(repo, newest, earlier);
  }
  const known = { newest: newest.tag };
  const behind = isBehind(found.current, newest.tag);
  const missing = missingBuild(found.current, deps);
  if (owesNothing({ behind, missing, stale: found.stale, earlier })) return recordOf(repo, known, undefined);
  const step = { repo, tag: stepTag(found.current, newest.tag), earlier };
  const moved = behind || missing.length > 0 ? movePlugin(deps, lines, { ...step, before: found.current, missing }) : { entries: found, movedTo: null };
  if ("failure" in moved) return recordOf(repo, known, moved.failure);
  return recordOf(repo, known, settlePlugin(deps, lines, step, moved));
}

/**
 * Whether upkeep owes the plugin nothing: not behind the newest tag, no build of it missing, no stale copy standing and no restart owed.
 * @param seams the plugin's standing: whether it is behind, the builds missing from it, the stale copies that stand and the last run's failure
 * @param seams.behind whether the installed build is behind the newest tag
 * @param seams.missing the builds that are missing
 * @param seams.stale the stale copies that stand
 * @param seams.earlier the last run's failure, when it had one
 * @returns whether upkeep owes the plugin nothing
 */
function owesNothing(seams: { behind: boolean, missing: readonly string[], stale: readonly InstalledPlugin[], earlier: PluginFailure | undefined }): boolean {
  return !seams.behind && seams.missing.length === 0 && seams.stale.length === 0 && !restartOwed(seams.earlier);
}

/**
 * The tag every step for `plugin` is run and said at: `newest` when the plugin is behind it, else the plugin's own release tag, which is `newest` or one ahead of it when a tag was taken down upstream. A plugin is
 * never moved back.
 */
const stepTag = (plugin: InstalledPlugin, newest: string): string => (isBehind(plugin, newest) ? newest : plugin.ref!);

/** The newest release tag of `repo`, read with `remoteTags`, or why it cannot be read. */
function newestTagOrWhy(repo: string, remoteTags: (repo: string) => string): { tag: string } | { why: string } {
  try {
    return { tag: newestPluginTag(repo, remoteTags) };
  } catch (err) {
    return { why: (err as Error).message };
  }
}

/** Whether `earlier`, the last run's record, is a terminal that did not restart onto the current copy: this run restarts it again, whichever tag the record names. */
const restartOwed = (earlier: PluginFailure | undefined): boolean => earlier?.command === TERMINAL_START_COMMAND;

/** Whether `earlier`, the last run's record, is an uninstall of a stale copy that did not take: the terminal restarted onto the current copy before it. */
const uninstallOwed = (earlier: PluginFailure | undefined): boolean => earlier?.command.startsWith(pluginUninstallCommand("")) === true;

/**
 * Repairs `repo` at the release tag it is on (the newest, when it is on none), makes the terminal run it, and removes its stale copies: the repair of a plugin whose build is gone (A11-500, A11-469), which a
 * person asks for, so an earlier failure does not hold it. A `wanted` tag newer than the plugin's moves it there instead: the retry of a move upkeep holds. Records
 * nothing: the next upkeep run reads the result from plugins.json and the plugin's folder. THROWS with what did not take.
 * @param deps what the reinstall runs: upkeep's seams but the status file's
 * @param repo the plugin, as `owner/repo`
 * @param wanted the release tag to install, or nothing to repair the one the plugin is on
 * @returns what it did
 */
export function reinstallPlugin(deps: PluginReinstallDeps, repo: string, wanted?: string): string {
  const found = pluginEntries(deps.pluginsJson(), repo);
  if (found === null) throw new Error(`herdr's plugins.json does not list ${repo}`);
  const lines: Lines = { said: [], failed: [], newlyFailed: [] };
  const { ref } = found.current;
  const tag = wanted ?? (ref !== null && isReleaseTag(ref) ? ref : newestPluginTag(repo, deps.remoteTags));
  const step = { repo, tag, earlier: undefined };
  const moved = movePlugin(deps, lines, { ...step, before: found.current, missing: missingBuild(found.current, deps) });
  if (!("failure" in moved)) settlePlugin(deps, lines, step, moved);
  if (lines.failed.length > 0) throw new Error(lines.failed.join("; "));
  return lines.said.join("; ");
}

/** The newest release tag of `repo`, as onboard and update read it. THROWS with the reason: git failed, or the repository has no release tag. */
export function newestPluginTag(repo: string, remoteTags: (repo: string) => string = gitRemoteTags): string {
  const tag = newestReleaseTag(tagListing(repo, remoteTags));
  if (tag === null) throw new Error(`${repo} has no release tag, and atomaut installs a plugin only at a release tag, never a branch`);
  return tag;
}

function tagListing(repo: string, remoteTags: (repo: string) => string): string {
  try {
    return remoteTags(repo);
  } catch (err) {
    throw new Error(`could not list the release tags of ${repo}: ${String((err as Error).message).trim().split("\n")[0]}`);
  }
}

/** Where an installed plugin is, as a person reads it: its release tag, else the commit it was pinned to (`@35bf28fa`). */
export function describeInstalled(plugin: InstalledPlugin): string {
  if (plugin.ref !== null && isReleaseTag(plugin.ref)) return plugin.ref;
  if (plugin.commit !== null) return `@${plugin.commit.slice(0, 8)}`;
  return plugin.ref ?? "its default branch";
}

type Moved = Readonly<{ entries: PluginEntries; movedTo: string | null }> | Readonly<{ failure: PluginFailure | undefined }>;

/** What herdr printed, as an error line says it. */
const herdrSaid = (result: RunResult): string => `herdr said:\n${herdrOutput(result)}`;

/** herdr's own words for a step: stdout then stderr, trimmed, the last 20 lines and at most 2,000 characters, so a build error shows and a log is not flooded. */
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

/** Installs the plugin `move` names at its tag through `deps`, with bun leading PATH, and reads it back from plugins.json and its folder; says what happened in `lines`. */
function movePlugin(deps: PluginReinstallDeps, lines: Lines, move: Move): Moved {
  const { repo, tag } = move;
  const { command, run, speaker, folder } = installStep(deps, { repo, tag, repairRoot: isReinstall(move) ? move.before.root : null });
  if (installTried(move.earlier, command, tag)) return { failure: move.earlier };
  const bunDir = deps.bunDir();
  if (bunDir === null) {
    lines.failed.push(`${leadOf(move)}${isReinstall(move) ? "" : `, and ${tag} is out`}; it builds with bun, which this machine has none of in ~/.bun/bin or on PATH. Run \`atomaut onboard\`, which installs bun`);
    return { failure: undefined };
  }
  const installed = run({ PATH: `${bunDir}:${deps.path}` });
  const said = `${speaker} said:\n${herdrOutput(installed)}`;
  const failed = (line: string): Moved => ({ failure: recordFailure(deps, lines, { command, tag, output: herdrOutput(installed) }, { line: `${line}; ${said}`, earlier: move.earlier }) });
  if (installed.status !== 0) return failed(`${leadOf(move)} and \`${command}\`${folder} failed (exit ${installed.status})`);
  const entries = pluginEntries(deps.pluginsJson(), repo);
  if (entries === null || entries.current.ref !== tag) return failed(`\`${command}\`${folder} ran, but herdr's plugins.json does not list ${repo} at ${tag}`);
  const still = missingBuild(entries.current, deps);
  if (still.length > 0) return failed(`\`${command}\`${folder} ran, but the herdr plugin ${repo} at ${tag} still has ${describeMissing(still)} in ${entries.current.root}`);
  lines.said.push(takenLine(move, command));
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
 */
function recordFailure(deps: Pick<HerdrUpkeepDeps, "now">, lines: Lines, failure: Omit<PluginFailure, "at">, { line, earlier }: Readonly<{ line: string; earlier: PluginFailure | undefined }>): PluginFailure {
  if (earlier?.tag === failure.tag && earlier.command === failure.command) return earlier;
  lines.failed.push(line);
  lines.newlyFailed.push(line);
  return { ...failure, at: new Date(deps.now()).toISOString() };
}

/**
 * Makes the terminal run the current copy of the web UI, then removes the stale copies. A retried uninstall follows a restart that took in the run that recorded it, so the terminal is not restarted again every
 * run the uninstall keeps failing. Other plugins have no service to restart.
 * @param deps what upkeep runs
 * @param lines what the run says
 * @param step the plugin, its tag and the last run's record
 * @param moved the plugin now
 * @param moved.entries its copies in plugins.json
 * @param moved.movedTo the tag it moved to in this run, or null when it did not move
 * @returns the failure, if any, of a restart that was refused or the first uninstall that did not take
 */
function settlePlugin(deps: PluginReinstallDeps, lines: Lines, step: Step, moved: { entries: PluginEntries; movedTo: string | null }): PluginFailure | undefined {
  const { entries, movedTo } = moved;
  const restarted = movedTo === null && uninstallOwed(step.earlier) && step.earlier?.tag === step.tag;
  if (step.repo === TERMINAL_PLUGIN && !restarted) {
    const terminal = terminalRunsCurrent(deps, lines, step, { movedTo, staleLeft: entries.stale.length > 0 });
    if (!terminal.runsCurrent) return terminal.failure;
  }
  return removeStale(deps, lines, step, entries.stale);
}

/**
 * Whether no terminal unit can still name the old copy: the service restarted onto the current one, or none is registered. A STOPPED unit keeps the old `plugin_root` and a service manager may start it
 * again, so the stale copies stay (quietly: `doctor` warns, and `atomaut start terminal` writes the unit again). A refusal is said and recorded, and leaves them too; the next run restarts the terminal
 * again, stopped or running, since a refused restart may have left it stopped (A11-500).
 * @param deps what upkeep runs
 * @param lines what the run says
 * @param step the web UI's tag, and the last run's record
 * @param at the web UI now
 * @param at.movedTo the tag it moved to in this run, or null when it did not move
 * @param at.staleLeft whether stale copies are left
 */
function terminalRunsCurrent(deps: PluginReinstallDeps, lines: Lines, step: Step, at: { movedTo: string | null; staleLeft: boolean }): { runsCurrent: boolean; failure?: PluginFailure } {
  const [{ tag, earlier }, { movedTo, staleLeft }] = [step, at];
  const state = deps.terminalState();
  if (state === "not-registered") return { runsCurrent: true };
  if (state !== "running" && !restartOwed(earlier)) return { runsCurrent: false };
  const refused = restartTerminal(deps, lines, tag);
  if (refused === null) return { runsCurrent: true };
  const lead = movedTo === null ? `the herdr web ui is at ${tag}, but` : "the herdr web ui moved, but";
  const line = `${lead} the terminal service did not restart: ${refused}.${staleLeft ? " The old copy stays until it does." : ""} Run \`${TERMINAL_START_COMMAND}\``;
  return { runsCurrent: false, failure: recordFailure(deps, lines, { command: TERMINAL_START_COMMAND, tag, output: refused }, { line, earlier }) };
}

/**
 * Uninstalls each stale copy of a plugin.
 * @param deps what upkeep runs
 * @param lines what the run says
 * @param step the plugin, its tag and the last run's record
 * @param stale the copies to uninstall
 * @returns the failure of the first uninstall that did not take
 */
function removeStale(deps: PluginReinstallDeps, lines: Lines, step: Step, stale: readonly InstalledPlugin[]): PluginFailure | undefined {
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
  return recordFailure(deps, lines, { command, tag, output: herdrOutput(removed) }, { line, earlier });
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

/** Writes what this run saw of the newest releases, for `doctor`. A herdr version that cannot be read is said as a failure and recorded with its reason. */
function recordStatus(deps: HerdrUpkeepDeps, lines: Lines, plugins: readonly PluginRecord[]): void {
  const herdr = "version" in deps.newestHerdr ? { newest: deps.newestHerdr.version } : { why: deps.newestHerdr.why };
  if ("why" in herdr) lines.failed.push(`could not read herdr's newest version: ${herdr.why}`);
  writeStatusOrSay(deps, lines, { herdr, plugins });
}

function writeStatusOrSay(deps: HerdrUpkeepDeps, lines: Lines, seen: Pick<HerdrStatus, "herdr" | "plugins">): void {
  try {
    deps.writeStatus({ checkedAt: new Date(deps.now()).toISOString(), ...seen });
  } catch (err) {
    lines.failed.push(`could not write herdr-status.json: ${String((err as Error).message).split("\n")[0]}`);
  }
}
