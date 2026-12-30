// @ts-check
/**
 * CHECK HERDR: installed, version, where it runs, integrations and plugins.
 */

import type { Repair, RepairResult } from "../../../plugins/manifest/doctor.types.ts";
import type { TicketSettings } from "../../../ticket-mode/settings/index.types.ts";
import { herdrCopiesChecks } from "../../herdr/herdr-copies.ts";
import { handInstallCommand, TOOL_HERDR_VERSION } from "../../herdr/herdr-install.ts";
import { wantedIntegrations } from "../../herdr/herdr-integrations-wanted.ts";
import type { HerdrPlace } from "../../herdr/herdr-place.types.ts";
import type { InstalledPlugin } from "../../herdr/herdr-plugins.types.ts";
import { isUnknownToHerdr } from "../../herdr/herdr-status.ts";
import type { HerdrStatusFile } from "../../herdr-upkeep/herdr-upkeep.ts";
import { describeInstalled, describeMissing, HERDR_PLUGINS, herdrVersionOf, isBehind, isHerdrBehind, isInstallCommand, missingBuild, pluginEntries, pluginInstallCommand, pluginUninstallCommand } from "../../herdr-upkeep/herdr-upkeep.ts";
import type { HerdrIntegration } from "../../herdr-upkeep/integrations.ts";
import { HERDR_INTEGRATIONS, integrationInstallCommand, integrationStates } from "../../herdr-upkeep/integrations.ts";
import type { ServiceState } from "../../service.ts";
import { startRepair, toolRepair, updateRepair } from "../atomaut-repairs.ts";
import type { DoctorDependencies } from "../doctor-dependencies.types.ts";
import type { Runnable } from "../doctor-repair.types.ts";
import { guardedRepair, programRepair } from "../doctor-repair/repair-makers.ts";
import { failed, ok, warned, withRepair } from "./check-row.ts";
import type { Check } from "./check-row.types.ts";
import type { FailedStepPlugin, HerdrScopeSession, PluginRowDependencies, PluginStatusRow, RecordedFailure, RecordedStep, UnbuiltPlugin } from "./herdr-rows.types.ts";
import { registeredCheck } from "./service-rows.ts";

/**
 * The `herdr` row and the `herdr version` row, read the way `diagnose` reads them and with no status file (HEY-19): what the rest of the report says of herdr is not asked. A herdr that is not on PATH is
 * the `herdr` row alone, as in the report.
 * @param dependencies the PATH lookup, the version of `herdr` read now, and the platform, CPU and environment the hand command names
 */
export function herdrRows(dependencies: Pick<DoctorDependencies, "which" | "herdrVersion" | "platform" | "arch" | "env">): Check[] {
  const found = dependencies.which("herdr");
  return [herdrRow(found, dependencies), ...(found === null ? [] : herdrVersionCheck(dependencies, { kind: "absent" }))];
}

/**
 * The `herdr` row: the path of the `herdr` on PATH (`found`), or the failure that onboard and `doctor --fix` mend.
 * @param found where `which("herdr")` found it, or null
 * @param dependencies the platform, CPU and environment the hand command names, and the repairs that install herdr
 */
export function herdrRow(found: string | null, dependencies: Pick<DoctorDependencies, "platform" | "arch" | "env" | "repairs">): Check {
  if (found !== null) return ok("herdr", found);
  return withRepair(failed("herdr", "`herdr` is not on PATH", `run \`atomaut onboard\`, which installs herdr ${TOOL_HERDR_VERSION}, or by hand: \`${handInstallCommand(dependencies.platform, dependencies.arch, dependencies.env)}\``), herdrInstallRepair(dependencies));
}

/**
 * herdr's repair when it is missing: the herdr this release pins, put in place as onboard puts it.
 * @param dependencies the repairs that install herdr
 */
function herdrInstallRepair(dependencies: Pick<DoctorDependencies, "repairs">): Repair | undefined {
  const { repairs } = dependencies;
  if (repairs === undefined) return undefined;
  return guardedRepair(`install herdr ${TOOL_HERDR_VERSION}, the version this release pins`, async () => {
    const { path, version } = await repairs.installHerdr();
    return `installed herdr ${version} at ${path}`;
  });
}

/** The fix for a herdr server that runs outside its service, or a service that is not registered. */
const MOVE_HERDR = "run `atomaut start herdr --move` at a quiet moment: it stops the server that runs outside the unit and starts the unit (every pane restarts once)";

/**
 * Where the herdr server of the tickets session runs, for the herdr scope row: null, and not asked, without a host file or a registered instance.
 * @param settings the tickets settings of the host file, or null when there is none
 * @param instanceState the instance's service state
 * @param dependencies the reads of the doctor, here the herdr place of a session
 */
export function herdrPlaceOf(settings: TicketSettings | null, instanceState: ServiceState, dependencies: DoctorDependencies): HerdrPlace | null {
  return settings === null || instanceState === "not-registered" ? null : dependencies.herdrPlace(settings.herdrSession);
}

/**
 * Where the herdr server of the tickets session runs. It passes in `atomaut-herdr.service`, where a restart of the instance, the ui or the terminal never reaches it. It fails inside
 * the instance's cgroup (a restart of the instance ends every worker) and in the old transient scope, with the `--move` that fixes both. Checked only when the instance is registered and a host file
 * names the session.
 * @param settings the tickets settings of the host file, or null when there is none
 * @param place where the herdr server runs, or null when it is not asked
 * @param dependencies the reads of the doctor
 */
export function herdrScopeChecks(settings: TicketSettings | null, place: HerdrPlace | null, dependencies: DoctorDependencies): Check[] {
  if (settings === null || place === null) return [];
  const session = settings.herdrSession;
  const service = registeredCheck("herdr", dependencies, { what: "it holds every worker's pane" });
  const scope = herdrScopeRow(place, { session, registered: service.ok }, dependencies);
  return [service, scope];
}

/**
 * The "herdr scope" row for where the server of `session` runs.
 * @param place where the herdr server runs
 * @param scope the session and whether the herdr service is registered
 * @param scope.session the tickets session whose server it is
 * @param scope.registered whether the herdr service is registered
 * @param dependencies the reads and repairs of the doctor
 */
function herdrScopeRow(place: HerdrPlace, { session, registered }: HerdrScopeSession, dependencies: DoctorDependencies): Check {
  const name = "herdr scope";
  if (place.kind === "unknown") return ok(name, `could not be checked, so where herdr runs is not known: ${place.why}`);
  if (place.kind === "none") {
    return registered ? ok(name, `no herdr server runs for session ${session} yet; the herdr service is registered and starts it`)
      : withRepair(failed(name, `no herdr server runs for session ${session}, and the herdr service is not registered`, "run `atomaut start herdr`"), startRepair(dependencies, "herdr", "not-registered"));
  }
  if (place.kind === "unit") return ok(name, `the herdr server for session ${session} is in atomaut-herdr.service (${place.where}), so a restart of the instance, the ui or the terminal never reaches it`);
  const where = place.kind === "instance" ? `the instance's cgroup (${place.where}), the same place as the instance: a restart of the instance interrupts every worker`
    : `${place.where}, a scope the instance started: it survives a restart but is not the service, and carries the instance's working directory`;
  return withRepair(failed(name, `the herdr server for session ${session} is in ${where}`, MOVE_HERDR), toolRepair(dependencies, ["start", "herdr", "--move"], "restart"));
}

/**
 * What a person does to bring herdr to the version this release pins: restarting it ends every pane, so `atomaut update` never does it. Not `herdr update`, which installs the newest version and not the pin.
 * @param dependencies the platform, CPU and environment the hand install command names
 */
const pinnedHerdrStep = (dependencies: Pick<DoctorDependencies, "platform" | "arch" | "env">): string =>
  `at a quiet moment, with no live run on the board, run \`${handInstallCommand(dependencies.platform, dependencies.arch, dependencies.env)}\`, then \`atomaut stop herdr\` and \`atomaut start herdr\`: every pane restarts once`;

/**
 * herdr and each plugin atomaut installed WARN when behind the newest release the last `atomaut update` recorded. The installed side is read now, so a hand fix shows at once, and no row makes a network call.
 * @param dependencies the reads the rows make (herdr's integrations, version, status file and plugins) and the repairs they may carry
 */
export function herdrUpkeepChecks(dependencies: DoctorDependencies): Check[] {
  const status = dependencies.herdrStatus();
  const rows = [...herdrIntegrationChecks(dependencies), ...herdrVersionCheck(dependencies, status), ...herdrPluginRows(dependencies, status), ...herdrCopiesChecks(dependencies.herdrPluginCopies?.() ?? null)];
  return status.kind === "unreadable"
    ? [...rows, withRepair(failed("herdr status", `the herdr status file cannot be read: ${status.why}`, "run `atomaut update`, which writes the file again, or check its permissions"), updateRepair(dependencies))]
    : rows;
}

function herdrIntegrationChecks(dependencies: DoctorDependencies): Check[] {
  const wanted = wantedIntegrations(dependencies);
  const installAll = `run ${wanted.map((name) => `\`${integrationInstallCommand(name)}\``).join(" and ")}`;
  const read = dependencies.herdrIntegrations();
  if (read.status !== 0) {
    const why = (read.stderr || read.stdout).trim().split("\n", 1)[0] || `exit ${read.status}`;
    return [withRepair(failed("herdr integrations", `\`herdr integration status\` cannot be read: ${why}`, installAll), integrationsRepair(wanted, dependencies))];
  }
  const without = HERDR_INTEGRATIONS.filter((name) => !wanted.includes(name)).map((name) => ok(`herdr ${name} integration`, `not installed: this host has no ${name}`));
  return [...integrationStates(read.stdout).filter(({ name }) => wanted.includes(name)).map((state) => integrationCheck(state, dependencies)), ...without];
}

/**
 * The doctor row for one herdr integration: current passes. One this herdr build predates (herdr prints no line for it) warns with the herdr upgrade, since the install command cannot teach a herdr that does not know the name; a failing row plus a repair every cycle is noise on a frozen fleet. Otherwise it fails: the `claude` and `codex` integrations are how herdr knows each agent's state and resumes its session.
 * @param state the integration's name and its state
 * @param dependencies the repairs the row may carry
 */
function integrationCheck(state: ReturnType<typeof integrationStates>[number], dependencies: DoctorDependencies): Check {
  const row = `herdr ${state.name} integration`;
  if (state.state === "current") return ok(row, state.detail);
  if (isUnknownToHerdr(state)) return warned(row, `not listed by herdr: this herdr build predates the ${state.name} integration, so no ${state.name} worker can run on it`, pinnedHerdrStep(dependencies));
  return withRepair(failed(row, state.detail, `run \`${integrationInstallCommand(state.name)}\`, which \`atomaut update\` also runs`), integrationsRepair([state.name], dependencies));
}

/**
 * The herdr integrations' repair: `herdr integration install <name>` for each, one after the other, since herdr writes each agent's hooks and two installs at once would race on its config.
 * @param names the integrations to install
 * @param dependencies the repairs that run herdr
 */
function integrationsRepair(names: readonly HerdrIntegration[], dependencies: DoctorDependencies): Repair | undefined {
  const { repairs } = dependencies;
  if (repairs === undefined) return undefined;
  const installs = names.map((name) => programRepair(repairs, { file: "herdr", args: ["integration", "install", name] }));
  return { says: installs.map(({ says }) => says).join(" and "), run: async () => runInstallsInTurn(installs) };
}

async function runInstallsInTurn(installs: readonly Runnable[]): Promise<RepairResult> {
  const results: RepairResult[] = [];
  for (const install of installs) results.push(await install.run());
  return { ok: results.every((result) => result.ok), line: results.map(({ line }) => line).join("; ") };
}

/**
 * herdr's version against the one this release pins: a different one, older or newer, warns. The pin moves only as one deliberate whole-fleet run, since a restart ends every pane. The newest release the last `atomaut update` saw is told for information only.
 * @param dependencies the reader of herdr's version, and the platform, CPU and environment the hand command names
 * @param status what the last `atomaut update` recorded of the newest herdr release
 */
function herdrVersionCheck(dependencies: Pick<DoctorDependencies, "herdrVersion" | "platform" | "arch" | "env">, status: HerdrStatusFile): Check[] {
  const name = "herdr version";
  const installed = herdrVersionOf(dependencies.herdrVersion() ?? "");
  if (installed === null) return [ok(name, "herdr's version could not be read")];
  if (installed !== TOOL_HERDR_VERSION) return [withRepair(warned(name, `herdr ${installed}, this release pins ${TOOL_HERDR_VERSION}`, pinnedHerdrStep(dependencies)), { item: "frozen", says: pinnedHerdrStep(dependencies) })];
  const newest = status.kind === "status" && "newest" in status.status.herdr ? status.status.herdr.newest : null;
  const out = newest !== null && isHerdrBehind(installed, newest) ? ` (herdr ${newest} is out; the pin moves with an atomaut release)` : "";
  return [ok(name, `herdr ${installed}, the version this release pins${out}`)];
}

/**
 * One row for each plugin of `HERDR_PLUGINS` that herdr lists (A11-287). It FAILS when the plugin's build is gone from its folder (A11-469: herdr lists it, and it cannot run), and while the last `atomaut update`
 * recorded a step that did not take for the newest release (the update said so once); it WARNS when the plugin is behind that release or an older copy of it is still listed, and is ok
 * at the newest release with one copy. A plugin that is not installed has no row.
 * Exported so a command can read these rows from a stand-in (HEY-29).
 * @param dependencies herdr's `plugins.json`, the look into a plugin's folder, and the repairs a row may carry
 * @param status what the last `atomaut update` recorded of the newest releases
 */
export function herdrPluginRows(dependencies: PluginRowDependencies, status: HerdrStatusFile): Check[] {
  return HERDR_PLUGINS.flatMap((repository) => pluginRowsFor(repository, dependencies, status));
}

function pluginRowsFor(repository: string, dependencies: PluginRowDependencies, status: HerdrStatusFile): Check[] {
  const found = pluginEntries(dependencies.herdrPlugins(), repository);
  if (found === null) return [];
  const [name, at] = [`herdr plugin ${repository}`, describeInstalled(found.current)];
  const missing = missingBuild(found.current, dependencies);
  if (missing.length > 0) return [unbuiltCheck({ repo: repository, copy: found.current, missing }, dependencies)];
  return [pluginStatusCheck({ repo: repository, name, at, found }, status, dependencies)];
}

function pluginStatusCheck(plugin: Readonly<PluginStatusRow>, status: HerdrStatusFile, dependencies: PluginRowDependencies): Check {
  const { repo, name, at, found } = plugin;
  const recorded = status.kind === "status" ? status.status.plugins.find((entry) => entry.repo === repo) : undefined;
  const stale = herdrStaleCheck(name, at, found.stale);
  if (recorded === undefined) return stale ?? ok(name, `at ${at}; the newest release is not known until \`atomaut update\` has run`);
  if (!("newest" in recorded)) return stale ?? ok(name, `at ${at}; the newest release could not be read: ${recorded.why}`);
  if (recorded.failed !== undefined && isStillOwed(recorded.failed, recorded.newest, found.current)) return failedStepCheck({ repo, name, where: `at ${at}, the newest release is ${recorded.newest}` }, recorded.failed, dependencies);
  if (isBehind(found.current, recorded.newest)) return warned(name, `at ${at}, the newest release is ${recorded.newest}`, `run \`atomaut update\`, which moves it, or \`${pluginInstallCommand(repo, recorded.newest)}\``);
  return stale ?? ok(name, `at ${at}, which is the newest release`);
}

/**
 * Whether a step recorded as not taking is still to be taken for the newest release. An install is over once the copy, which the caller found built, is at that release: a repair or a hand fix took.
 * @param step the recorded step: its `command` and the release `tag` it was for
 * @param newest the newest release
 * @param copy the installed plugin's copy
 */
const isStillOwed = (step: Readonly<RecordedStep>, newest: string, copy: InstalledPlugin): boolean => step.tag === newest && (!isInstallCommand(step.command) || isBehind(copy, newest));

/**
 * The row of a plugin step the last update recorded as not taking for the newest release, with the plugin `where` it is. The update tries a restart or an uninstall again each run (A11-500), so their repair is
 * `atomaut update`; it does not run an install again for the release (HEY-78), so that repair installs it here.
 * @param plugin the plugin as `repo`, the row's `name`, and `where` the plugin is with its newest release
 * @param step the recorded step: its `command`, the release `tag` it was for, and herdr's `output`
 * @param dependencies what the repair runs on
 */
function failedStepCheck(plugin: Readonly<FailedStepPlugin>, step: Readonly<RecordedFailure>, dependencies: Pick<DoctorDependencies, "repairs">): Check {
  const [{ repo, name, where }, { command, tag, output }] = [plugin, step];
  const installs = isInstallCommand(command);
  const next = installs ? "`atomaut update` does not run it again for this release" : "`atomaut update` tries it again each run";
  const row = failed(name, `${where}, and \`${command}\` did not take: ${output.split("\n").at(-1)}`, `run \`${command}\` by hand and read its output; ${next}, and stops reporting this once it takes`);
  return withRepair(row, installs ? installRepair(dependencies, repo, tag) : updateRepair(dependencies));
}

/**
 * The repair that installs the plugin `repo` at `tag`, or repairs the release it is on. It is held inside the update, which has its own rule for when it installs.
 * @param dependencies what the repair runs on
 * @param repository the plugin as `owner/repo`
 * @param tag the release to install, when one is named
 */
function installRepair(dependencies: Pick<DoctorDependencies, "repairs">, repository: string, tag?: string): Repair | undefined {
  const { repairs } = dependencies;
  if (repairs === undefined) return undefined;
  const install = guardedRepair(`reinstall the herdr plugin ${repository}, installing bun first when this machine has none`, () => repairs.reinstallHerdrPlugin(repository, tag));
  return { ...install, runs: "install" };
}

/**
 * The row of a herdr plugin whose folder lacks what its build leaves (A11-469): herdr lists it, and it cannot run. Its repair reinstalls it, installing bun first when this machine has none. Inside the update the
 * repair is held, as an `atomaut update` repair is: the update's own upkeep has just reinstalled it, and a second build in the same run would add nothing.
 * @param plugin the plugin as `repo` (`owner/repo`), its copy in plugins.json (`copy`), and the build folders its root lacks (`missing`)
 * @param dependencies what the repair runs on
 */
function unbuiltCheck(plugin: Readonly<UnbuiltPlugin>, dependencies: Pick<DoctorDependencies, "repairs">): Check {
  const { repo, copy, missing } = plugin;
  const row = failed(`herdr plugin ${repo}`, `at ${describeInstalled(copy)}, and its folder ${copy.root} has ${describeMissing(missing)}, so it cannot run`, "run `atomaut doctor --fix`, which installs bun when this machine has none and reinstalls it; `atomaut update` tries that once per release where bun is installed");
  return withRepair(row, installRepair(dependencies, repo));
}

/**
 * The warning for older copies of a plugin that a renamed manifest id left listed, or undefined when there are none.
 * @param name the row's name
 * @param at where the plugin is with its newest release
 * @param stale the older copies still listed
 */
function herdrStaleCheck(name: string, at: string, stale: readonly InstalledPlugin[]): Check | undefined {
  if (stale.length === 0) return undefined;
  const ids = stale.map(({ pluginId }) => pluginId);
  return warned(name, `at ${at}, and an older copy is still listed: ${ids.join(", ")}`, `run ${ids.map((id) => `\`${pluginUninstallCommand(id)}\``).join(" and ")}, which \`atomaut update\` also runs`);
}
