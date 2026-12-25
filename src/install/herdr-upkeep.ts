// @ts-check
/**
 * module: keep herdr's side of an install current -- its claude, codex and (where opencode is) opencode integrations, and the herdr plugins atomaut installed (A11-184).
 *
 * HERDR'S INTEGRATIONS ARE HOW IT KNOWS AN AGENT'S STATE (working, done, blocked) AND RESUMES ITS SESSION AFTER A RESTART, and the board reads agent status from herdr. They are versioned by
 * herdr, so a herdr upgrade leaves them `outdated (v8 < v10)` until `herdr integration install <name>` runs again; nothing did, until this module. Likewise `devswha/herdr-web-ui` was
 * installed with no `--ref`, which pinned a commit of its default branch, and nothing moved it afterwards.
 *
 * ONE MODULE, THREE CALLERS: `onboard` installs the integrations and the web UI at its newest release tag; `update` runs `herdrUpkeep` at the end of every run, beside the plugin upkeep; `doctor`
 * reads the same parsers and the status file `herdrUpkeep` writes. PURE over injected seams, as `terminal.ts` and `plugin-install.ts` are: no test runs `herdr`, `git ls-remote` or the network.
 *
 * A PLUGIN IS FOUND IN `plugins.json` BY ITS SOURCE REPOSITORY, never by its manifest id (`herdr-plugins.ts`, A11-287): at v0.4.16 the web UI renamed its id, herdr added a second entry beside the old one, and
 * a reader that took the first match read the old copy for ever. Of the copies of one repository the newest release is current; the others are STALE, and upkeep removes them once the terminal service
 * runs the current one. A step that does not take is said ONCE and recorded for `doctor`; a restart or an uninstall is tried again each run (A11-500), an install not at that tag (HEY-78), and a
 * plugin that cannot run is repaired (A11-469). `keepPlugin` says how. A step that takes, a newer tag, or a hand fix ends the record.
 *
 * A PLUGIN MOVES ONLY TO A RELEASE TAG (`vX.Y.Z`, `release-tag.ts`), never to a branch, so a broken upstream `main` is never pulled; a remote with no release tag is a refusal, not a fall-back.
 * Only a plugin on `HERDR_PLUGINS` is touched: one a person installed into herdr by hand is theirs. A herdr UPGRADE is a person's step: restarting herdr ends every live pane (ADR 0004), so
 * this module only reports the newest version for `doctor` to warn about, and never runs `herdr update`.
 */
import { execFileSync } from "node:child_process";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { chooseReleaseTag, compareReleaseTags, isReleaseTag, LATEST } from "../lib/release-tag.ts";
import { fetchHerdrNewest, firstLine, isHerdrBehind, herdrVersionOf, runHerdr } from "./herdr/herdr-program.ts";
import type { HerdrNewest, HerdrRun } from "./herdr/herdr-program.types.ts";
import { installedPlugin, pluginEntries } from "./herdr/herdr-plugins.ts";
import type { InstalledPlugin, PluginEntries } from "./herdr/herdr-plugins.types.ts";
import { TERMINAL_PLUGIN } from "./terminal.ts";
import { isUnknownToHerdr } from "./herdr/herdr-status.ts";
import type { HerdrStatus, HerdrStatusFile, PluginFailure, PluginRecord } from "./herdr/herdr-status.types.ts";
import { describeInstalled, missingBuild, movePlugin, isRestartOwed, settlePlugin } from "./herdr-upkeep/plugin-moves.ts";
import { levelLine } from "../lib/level-line.ts";
import type { HerdrUpkeepDependencies, Lines, PluginReinstallDependencies } from "./herdr-upkeep/upkeep-seams.types.ts";

/** The herdr integrations atomaut needs: the agents it runs (`opencode` since 2026-12-06, when a row could first name it; herdr 0.9.3 lists it `current (v13)`). */
export const HERDR_INTEGRATIONS = ["claude", "codex", "opencode"] as const;
export type HerdrIntegration = (typeof HERDR_INTEGRATIONS)[number];

/** The herdr plugins atomaut installs and keeps current (today only the web terminal). Each builds with bun, so a move runs with bun's directory leading `PATH`. */
export const HERDR_PLUGINS: readonly string[] = [TERMINAL_PLUGIN];

/**
 * The command that installs (or reinstalls) one integration: what a failure and a failing doctor row name.
 * @param name the integration
 */
export const integrationInstallCommand = (name: HerdrIntegration): string => `herdr integration install ${name}`;

export { isInstallCommand, PLUGIN_INSTALL_ACTION, pluginInstallCommand } from "./herdr/herdr-plugin-step.ts";

export { describeInstalled, describeMissing, herdrOutput, missingBuild, pluginUninstallCommand } from "./herdr-upkeep/plugin-moves.ts";

export type IntegrationState = Readonly<{ name: HerdrIntegration; state: "current" | "outdated" | "missing"; detail: string }>;

export { installedPlugin, pluginEntries, type InstalledPlugin, type PluginEntries };

/**
 * Whether the plugin is behind `newest`: it is not on a release tag at all (a commit, a branch, none), or on an older one.
 * @param plugin the installed plugin
 * @param newest the newest release tag
 */
export const isBehind = (plugin: InstalledPlugin, newest: string): boolean => plugin.ref === null || !isReleaseTag(plugin.ref) || compareReleaseTags(plugin.ref, newest) < 0;

/**
 * The newest release tag in the text of `git ls-remote --tags`, or null when it names none. A pre-release, a branch and a moving name are never chosen.
 * @param lsRemote the text of `git ls-remote --tags`
 */
export const newestReleaseTag = (lsRemote: string): string | null =>
  chooseReleaseTag([...lsRemote.matchAll(/\srefs\/tags\/(\S+?)(?:\^\{\})?$/gm)].map((match) => match[1]), LATEST);

/**
 * `git ls-remote --tags` of a GitHub repository as the update runs git: sandboxed, and bounded in time. THROWS when git fails.
 * @param repo the repository, as `owner/repo`
 */
export const gitRemoteTags = (repo: string): string =>
  execFileSync("git", ["ls-remote", "--tags", `https://github.com/${repo}`], { encoding: "utf8", env: sandboxGitEnv(), timeout: 60_000, stdio: ["ignore", "pipe", "pipe"] });

export { fetchHerdrNewest, isHerdrBehind, herdrVersionOf, runHerdr, type HerdrNewest, type HerdrRun };

export { herdrStatusPath, readHerdrStatus, writeHerdrStatus } from "./herdr/herdr-status.ts";
export type { HerdrStatus, HerdrStatusFile, PluginFailure, PluginRecord } from "./herdr/herdr-status.types.ts";

export type { HerdrUpkeepDependencies as HerdrUpkeepDeps, PluginReinstallDependencies as PluginReinstallDeps } from "./herdr-upkeep/upkeep-seams.types.ts";

/** What upkeep did, as `update` logs it: a line for each change, and a line for each step that failed. `newFailures` counts the plugin steps that failed for the first time in this run (each also recorded in the status file): the update run that sees one exits 1, and a later run held on the same tag does not. */
export type HerdrUpkeep = Readonly<{ said: readonly string[]; failed: readonly string[]; newFailures: number }>;

/** What upkeep did, from what the run said in `lines`: its new failures counted. */
const upkeepOf = (lines: Lines): HerdrUpkeep => ({ said: lines.said, failed: lines.failed, newFailures: lines.newlyFailed.length });

/**
 * Called at the end of every `update`. Re-installs each integration this host wants when herdr says it is outdated or missing, moves each installed plugin of `HERDR_PLUGINS` to its newest
 * release tag, restarts the TERMINAL service when the web UI moved or was reinstalled (only if it was running, or a refused restart is owed), and records the newest versions for `doctor`. herdr itself and the instance are never
 * restarted. Never throws. Says nothing when there is nothing to change, so a quiet ten-minute run adds no line to the log, and nothing at all on a machine where herdr cannot start.
 * @param deps what upkeep runs
 */
export function herdrUpkeep(deps: HerdrUpkeepDependencies): HerdrUpkeep {
  const lines: Lines = { said: [], failed: [], newlyFailed: [] };
  keepUnlessStopped(deps, lines);
  return upkeepOf(lines);
}

/**
 * A machine whose herdr cannot start (it is not installed here) has nothing to keep current: `doctor` fails its `herdr` row, and a line in the log every ten minutes would add nothing.
 * @param deps what upkeep runs
 * @param lines what the run says
 */
function keepUnlessStopped(deps: HerdrUpkeepDependencies, lines: Lines): void {
  try {
    if (deps.herdr(["--version"]).status !== null) keepCurrent(deps, lines);
  } catch (err) {
    lines.failed.push(`herdr upkeep stopped: ${String((err as Error).message).split("\n")[0]}`);
  }
}

function keepCurrent(deps: HerdrUpkeepDependencies, lines: Lines): void {
  keepIntegrations(deps, lines);
  const plugins = keepPlugins(deps, lines);
  recordStatus(deps, lines, plugins);
}

function keepIntegrations(deps: HerdrUpkeepDependencies, lines: Lines): void {
  const read = integrationsNow(deps);
  if ("why" in read) {
    lines.failed.push(`could not read \`herdr integration status\` (${read.why}), so herdr's integrations were not checked`);
    return;
  }
  const wanted = deps.integrations();
  const noOpencode = wanted.includes("opencode") ? null : levelLine("herdr's opencode integration is not installed: this host has no opencode", "info");
  deps.standing("herdr:opencode", noOpencode, (line) => lines.said.push(line));
  for (const before of read.states.filter((state) => wanted.includes(state.name) && state.state !== "current" && !isUnknownToHerdr(state))) reinstallIntegration(deps, lines, before);
}

/**
 * The integrations as herdr says them now, or why `herdr integration status` could not be read.
 * @param deps what upkeep runs
 */
function integrationsNow(deps: HerdrUpkeepDependencies): { states: IntegrationState[] } | { why: string } {
  const status = deps.herdr(["integration", "status"]);
  return status.status === 0 ? { states: integrationStates(status.stdout) } : { why: firstLine(status) };
}

/**
 * The state of each of `HERDR_INTEGRATIONS` in the text of `herdr integration status`, which prints one line per agent: `claude: current (v10) (<path>)`, `claude: outdated (v8 < v10)`,
 * `pi: not installed (<path>)`. A name with no line, or a line that is neither current nor outdated, is MISSING: an install is idempotent, so what is not known to be current is installed.
 * @param statusText the text of `herdr integration status`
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

function reinstallIntegration(deps: HerdrUpkeepDependencies, lines: Lines, before: IntegrationState): void {
  const installed = deps.herdr(["integration", "install", before.name]);
  if (installed.status !== 0) {
    lines.failed.push(`herdr's ${before.name} integration is ${before.detail}, and \`${integrationInstallCommand(before.name)}\` failed: ${firstLine(installed)}`);
    return;
  }
  const after = integrationAfter(deps, before.name);
  if (after?.state === "current") lines.said.push(`reinstalled herdr's ${before.name} integration (it was ${before.detail}; now ${after.detail})`);
  else lines.failed.push(`\`${integrationInstallCommand(before.name)}\` ran, but herdr's ${before.name} integration is still ${after?.detail ?? "not readable"}`);
}

/**
 * The state of the integration `name` as herdr says it now, or undefined when the status cannot be read.
 * @param deps what upkeep runs
 * @param name the integration
 */
function integrationAfter(deps: HerdrUpkeepDependencies, name: HerdrIntegration): IntegrationState | undefined {
  const read = integrationsNow(deps);
  return "states" in read ? read.states.find((state) => state.name === name) : undefined;
}

/**
 * Keeps each installed plugin of `HERDR_PLUGINS` current, and returns what to record of each.
 * @param deps what upkeep runs
 * @param lines what the run says
 */
function keepPlugins(deps: HerdrUpkeepDependencies, lines: Lines): PluginRecord[] {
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

/**
 * A record that keeps `failed` when there is one.
 * @param repo the plugin, as `owner/repo`
 * @param known the newest release tag, or why it cannot be read
 * @param failed the failure to keep, if any
 */
const recordOf = (repo: string, known: { newest: string } | { why: string }, failed: PluginFailure | undefined): PluginRecord => ({ repo, ...known, ...(failed === undefined ? {} : { failed }) });

/**
 * One plugin: move it to the newest release tag when it is behind, or repair it where it is when it cannot run (A11-469: a root with no release, and no `node_modules` or no `dist`, whatever release
 * plugins.json says), make the terminal run it, then remove the stale copies a renamed id left. A failed step is recorded for its tag and said once. A restart or an uninstall is TRIED AGAIN by the next run,
 * which says nothing when it fails the same way (A11-500). An install that failed at a tag is not run again at that tag (HEY-78, `isInstallTried`). plugins.json showing the plugin current and built, with no
 * stale copy and no restart owed, ends the record, as does a newer tag. A tag that cannot be read keeps the record whole.
 * @param deps what upkeep runs
 * @param lines what the run says
 * @param plugin the repository, its copies in plugins.json, and what the last run recorded as failing for it
 */
function keepPlugin(deps: HerdrUpkeepDependencies, lines: Lines, plugin: Readonly<{ repo: string; found: PluginEntries; earlier: PluginFailure | undefined }>): PluginRecord {
  const { repo, found, earlier } = plugin;
  const newest = newestTagOrWhy(repo, deps.remoteTags);
  if ("why" in newest) {
    lines.failed.push(`${newest.why}, so the herdr plugin ${repo} stays at ${describeInstalled(found.current)}`);
    return recordOf(repo, newest, earlier);
  }
  return recordOf(repo, { newest: newest.tag }, upkeepPlugin(deps, lines, { repo, found, earlier, tag: newest.tag }));
}

/**
 * The failure, if any, that upkeep of one plugin at `tag` leaves: nothing when the plugin owes nothing.
 * @param deps what upkeep runs
 * @param lines what the run says
 * @param plugin the repository, its copies in plugins.json, the last run's failure for it and the newest tag
 */
function upkeepPlugin(deps: HerdrUpkeepDependencies, lines: Lines, plugin: Readonly<{ repo: string; found: PluginEntries; earlier: PluginFailure | undefined; tag: string }>): PluginFailure | undefined {
  const { repo, found, earlier, tag } = plugin;
  const behind = isBehind(found.current, tag);
  const missing = missingBuild(found.current, deps);
  if (owesNothing({ behind, missing, stale: found.stale, earlier })) return undefined;
  const step = { repo, tag: stepTag(found.current, tag), earlier };
  const moved = behind || missing.length > 0 ? movePlugin(deps, lines, { ...step, before: found.current, missing }) : { entries: found, movedTo: null };
  if ("failure" in moved) return moved.failure;
  return settlePlugin({ deps, lines, step, moved });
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
  return !seams.behind && seams.missing.length === 0 && seams.stale.length === 0 && !isRestartOwed(seams.earlier);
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

/**
 * Repairs `repo` at the release tag it is on (the newest, when it is on none), makes the terminal run it, and removes its stale copies: the repair of a plugin whose build is gone (A11-500, A11-469), which a
 * person asks for, so an earlier failure does not hold it. A `wanted` tag newer than the plugin's moves it there instead: the retry of a move upkeep holds. Records
 * nothing: the next upkeep run reads the result from plugins.json and the plugin's folder. THROWS with what did not take.
 * @param deps what the reinstall runs: upkeep's seams but the status file's
 * @param repo the plugin, as `owner/repo`
 * @param wanted the release tag to install, or nothing to repair the one the plugin is on
 * @returns what it did
 */
export function reinstallPlugin(deps: PluginReinstallDependencies, repo: string, wanted?: string): string {
  const found = pluginEntries(deps.pluginsJson(), repo);
  if (found === null) throw new Error(`herdr's plugins.json does not list ${repo}`);
  const lines: Lines = { said: [], failed: [], newlyFailed: [] };
  const { ref } = found.current;
  const tag = wanted ?? (ref !== null && isReleaseTag(ref) ? ref : newestPluginTag(repo, deps.remoteTags));
  const step = { repo, tag, earlier: undefined };
  const moved = movePlugin(deps, lines, { ...step, before: found.current, missing: missingBuild(found.current, deps) });
  if (!("failure" in moved)) settlePlugin({ deps, lines, step, moved });
  if (lines.failed.length > 0) throw new Error(lines.failed.join("; "));
  return lines.said.join("; ");
}

/**
 * The newest release tag of `repo`, as onboard and update read it. THROWS with the reason: git failed, or the repository has no release tag.
 * @param repo the plugin, as `owner/repo`
 * @param remoteTags reads the tags of `repo`; the default is `git ls-remote`
 */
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

/**
 * Writes what this run saw of the newest releases, for `doctor`. A herdr version that cannot be read is said as a failure and recorded with its reason.
 * @param deps what upkeep runs
 * @param lines what the run says
 * @param plugins the plugins to record
 */
function recordStatus(deps: HerdrUpkeepDependencies, lines: Lines, plugins: readonly PluginRecord[]): void {
  const herdr = "version" in deps.newestHerdr ? { newest: deps.newestHerdr.version } : { why: deps.newestHerdr.why };
  if ("why" in herdr) lines.failed.push(`could not read herdr's newest version: ${herdr.why}`);
  writeStatusOrSay(deps, lines, { herdr, plugins });
}

function writeStatusOrSay(deps: HerdrUpkeepDependencies, lines: Lines, seen: Pick<HerdrStatus, "herdr" | "plugins">): void {
  try {
    deps.writeStatus({ checkedAt: new Date(deps.now()).toISOString(), ...seen });
  } catch (err) {
    lines.failed.push(`could not write herdr-status.json: ${String((err as Error).message).split("\n")[0]}`);
  }
}
