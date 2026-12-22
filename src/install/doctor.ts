#!/usr/bin/env node
// @ts-check
// command: doctor -- check an install: Node, the launcher on PATH, the host file, herdr, the tracker key, Linear's MCP and each service, each with its fix
//
// EACH CHECK SAYS WHAT IT FOUND AND, WHEN IT FAILED, THE ONE THING TO DO. `node` is the one on PATH, because that is the one the launcher runs, and
// not the one running this. The tracker key is read to prove it is there, and never printed. A service is asked twice: whether it is registered,
// and whether its port answers, because a registered service can still be a crashed one. A unit systemd refuses to load (`bad-setting`, A11-67)
// is said with the line systemd refused, because `is-active` reads it only as stopped.
//
// THE WEB TERMINAL (A11-66) is checked as the board uses it: `tickets.terminal` is set and on this machine's loopback, the terminal service is
// registered, and herdr web ui answers `/api/health` on the port that address names. A `tickets.terminal` served by another machine is that
// machine's to check. Linear's MCP (A11-71) is read from `claude mcp list`, which connects to each server, so "connected" is a real answer.
// The auto-update service is checked for being registered: it runs every ten minutes, so it has no port.
// HERDR HAS A SERVICE OF ITS OWN (A11-169): "herdr scope" passes when the server of the tickets session runs in it, and fails when it is inside the instance's cgroup or the old transient scope, with `atomaut start herdr --move`.
// Each live or parked run is listed with the version of atomaut it started on, beside the instance's.
// EACH PLUGIN `tickets.plugins` NAMES (A11-140) is checked as a worker's session gets it: it loads, and its declared contract matches the host's keys.
import { realpathSync } from "node:fs";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { parseTicketSettings, type TicketSettings } from "../ticket-mode/settings.ts";
import { type ProviderBlock } from "../ticket-mode/providers.ts";
import type { Concern } from "../plugins/concerns.ts";
import { type ConcernEntry, type PluginEntry, type PluginHealth, sectionHeader, sectionPlugins } from "../plugins/health.ts";
import { messagingPlaceWords, PROJECT_MESSAGING } from "../plugins/view.ts";
import { hasTicketOnlyShape } from "../ticket-mode/ticket-only-shape.ts";
import { type PluginProblems } from "../ticket-mode/plugins.ts";
import { realGit, uncommittedSettingsChecks } from "./settings-uncommitted.ts";
import { messageOf, repairAll } from "./doctor-repair.ts";
import { readLiveRuns } from "./instance-queue.ts";
import { judgeShellCommand, shellContext } from "./shell-command.ts";
import { PAIRING_STEPS } from "./terminal.ts";
import { claudeRows } from "./doctor-claude-login.ts";
import { testProgramChecks } from "./doctor-test-programs.ts";
import { defaultDoctorDeps, pluginsOf } from "./doctor-m1.ts";
import type { Check, DoctorDeps } from "./doctor-m1.ts";
import {
  aliasRepair, cloneKeyChecks, drawChecks, failed, fixOf, herdrRow, hostHistoryChecks,
  launcherCheck, loopChecks, ok, pnpmCheck, preflightChecks, repositoryCloneChecks,
  reviewerStartsCheck, runVersionChecks, textOrNull, uiBuildCheck, withRepair, writerCheck,
} from "./doctor-m2.ts";
import { CONTRACT_FIX, aliasChecks, boardFiguresWhenRunning, boardHealthChecks, chromiumChecks, drainChecks, flakyTestsCheck, herdrPlaceOf, herdrScopeChecks, herdrUpkeepChecks, hostPathOf, hostText, longWaitChecks, namedEntry, nodeCheck, placeReading, pluginHealthOf, providerRow, registeredCheck, reliabilityChecks, report, serviceChecks, spanRowsOf, terminalChecks, toolRepair, under, updateLagCheck, waitDayRowsOf, warned, watchdogCheck } from "./doctor-m3.ts";
import type { Machine } from "./doctor-m3.ts";
export { MIN_NODE_MAJOR, herdrPluginRows, herdrRows, report } from "./doctor-m3.ts";
export { connectorEdits, fixUiBuild } from "./doctor-m2.ts";
export { defaultDoctorDeps } from "./doctor-m1.ts";
export type { Check, DoctorDeps, RefusedStart, UiBuildReading } from "./doctor-m1.ts";

const NOT_CHECKED = "not checked: Claude Code's install record cannot be read for it";

const pluginFailed = (plugin: string, why: string, fix: string): Check => failed(`plugin ${plugin}`, why, fix);

const concernOf = (health: PluginHealth, concern: Concern): ConcernEntry => health.concerns.find((entry) => entry.concern === concern)!;

/** The registry's refusals, in a section of their own: they name no concern, so no plugin's section holds them. */
const registrySection = (health: PluginHealth): Check[] => under("refused by the registry", health.refused.map(({ plugin, failure }) => pluginFailed(plugin, failure.why, failure.fix)));

/** `atomaut doctor`: the report, after the repairs when `--fix` asks for them. */
async function doctorCommand(): Promise<void> {
  const { values } = parseArgs({ args: process.argv.slice(2), options: { fix: { type: "boolean" }, "dry-run": { type: "boolean" } }, strict: true });
  if (values["dry-run"] === true && values.fix !== true) {
    console.error("doctor: --dry-run says what --fix would repair, so it needs --fix");
    process.exit(2);
  }
  const deps = defaultDoctorDeps();
  if (values.fix === true) await repairFailingRows(deps, { dryRun: values["dry-run"] === true });
  const checks = await diagnose(deps);
  console.log(report(checks));
  process.exitCode = checks.every((check) => check.ok) ? 0 : 1;
}

/** A11-500: the repair of every failing row of `deps`, after which the caller diagnoses again for the report; with `dryRun` the process ends here. A queue that cannot be read is taken as live, so the herdr move waits. */
async function repairFailingRows(deps: DoctorDeps, { dryRun }: { dryRun: boolean }): Promise<void> {
  const lines = await repairAll(await diagnose(deps), { context: "doctor", dryRun, runsLive: () => (readLiveRuns() ?? 1) > 0 });
  console.log(lines.length === 0 ? "nothing to repair" : lines.join("\n"));
  if (dryRun) process.exit(0);
}

/** Every check, in the order a person fixes them. */
export async function diagnose(deps: DoctorDeps): Promise<Check[]> {
  const { check: host, settings, noProject } = hostCheck(deps);
  const launcher = deps.which("atomaut");
  const herdr = deps.which("herdr");
  const instanceState = deps.serviceState("instance");
  const instance = await serviceChecks("instance", settings?.port ?? 4747, instanceState, deps);
  const boardFigures = await boardFiguresWhenRunning(instanceState, settings, deps);
  const herdrPlace = herdrPlaceOf(settings, instanceState, deps);
  const ui = await serviceChecks("ui", settings?.uiPort ?? 4748, deps.serviceState("ui"), deps);
  const plugins = pluginsOf(settings, deps);
  const place = await placeReading({ noProject, deps });
  const terminal = await terminalChecks(settings, deps);
  const health = await pluginHealthOf(settings, deps, place);
  const sections = sectionsOf({ settings, health, terminal, deps });
  return [
    nodeCheck(deps),
    pnpmCheck(deps),
    launcherCheck(launcher),
    withRepair(judgeShellCommand(deps.shellCommand(), shellContext(deps.env, deps.home, hostText(deps))), toolRepair(deps, ["command:check", "--fix"])),
    host,
    ...await uncommittedSettingsChecks(hostText(deps), deps.git ?? realGit),
    ...aliasChecks(settings, deps),
    ...(noProject ? [] : await repositoryCloneChecks(settings, deps)),
    ...organisationCloneCheck(settings, deps),
    ...(noProject ? [] : await cloneKeyChecks(settings, deps)),
    herdrRow(herdr, deps),
    ...(herdr === null ? [] : herdrUpkeepChecks(deps)),
    ...claudeRows(deps),
    writerCheck(settings, plugins, deps),
    ...pluginChecks(settings, plugins),
    ...await preflightChecks(settings, deps),
    ...instance,
    ...boardHealthChecks(settings, boardFigures, deps),
    ...loopChecks(settings, deps),
    ...hostHistoryChecks(deps),
    ...drawChecks(settings, deps),
    ...reliabilityChecks(settings, boardFigures, deps),
    ...herdrScopeChecks(settings, herdrPlace, deps),
    ...ui,
    uiBuildCheck(deps),
    ...terminal,
    // One section per atomaut plugin, in concern order, each with the plugin's own rows and then the concern's row that summarises them (A11-163).
    ...sections,
    ok("pairing", PAIRING_STEPS),
    registeredCheck("auto-update", deps, { what: "it runs `atomaut update` every ten minutes" }),
    watchdogCheck(deps),
    updateLagCheck(settings?.updateMaxDeferHours ?? 2, deps),
    ...drainChecks(deps),
    ...longWaitChecks(deps),
    ...waitDayRowsOf(deps),
    ...spanRowsOf(deps),
    ...runVersionChecks(settings, deps),
    ...[flakyTestsCheck(settings, deps)].filter((check): check is Check => check !== null),
    ...chromiumChecks(deps),
    ...testProgramChecks(settings?.clones ?? {}, deps),
  ];
}

/** The report's sections `ask`'s health and settings give: the health summary alone when there are no settings, else one section per atomaut plugin, in concern order (A11-163). */
function sectionsOf(ask: { settings: TicketSettings | null; health: PluginHealth; terminal: readonly Check[]; deps: DoctorDeps }): Check[] {
  return ask.settings === null ? hostlessSections(ask.health) : pluginSections(ask.settings, ask.health, { terminal: ask.terminal }, ask.deps);
}

/**
 * One row listing every live repository of the organisation this machine has no clone of (A11-355). It is a warning, not a failure: the board clones each one itself, on its own sweep and the moment a plan or a worker names it, so the
 * row says what is still to come and does not stop an install. A list the code host would not give is said too, and a row that finds none missing is green.
 */
function organisationCloneCheck(settings: TicketSettings | null, deps: DoctorDeps): Check[] {
  const list = deps.unclonedRepositories?.bind(deps);
  if (settings === null || list === undefined) return [];
  const name = "organisation clones";
  const reading = listingOf(() => list(settings.clones));
  if ("unreadable" in reading) {
    // The listing runs as the code host's account: a refusal is its login's to mend (A11-500).
    return [withRepair(warned(name, `the organisation's repositories could not be listed (${reading.unreadable}), so doctor cannot say which have no clone`, "run `gh auth status`, and check the code host plugin in the host file"),
      { item: "access", says: "run `gh auth status`, and mend the code host account's login" })];
  }
  if (reading.uncloned.length === 0) return [ok(name, "every live repository of the organisation has a clone")];
  return [warned(name, `${reading.uncloned.length} live ${reading.uncloned.length === 1 ? "repository" : "repositories"} of the organisation ${reading.uncloned.length === 1 ? "has" : "have"} no clone: ${reading.uncloned.join(", ")}`,
    "the board clones each one on its next sweep (every few minutes), and the moment a plan or a worker names it")];
}

type CloneListing = ReturnType<NonNullable<DoctorDeps["unclonedRepositories"]>>;

/** What `list` answers, or an unreadable listing that says why it threw. */
function listingOf(list: () => CloneListing): CloneListing {
  try {
    return list();
  } catch (err) {
    return { unreadable: messageOf(err) };
  }
}

/** Every plugin section, in the order tracker, code host, publisher, reviewer, exposure, messaging, then what the registry refused. */
function pluginSections(settings: TicketSettings, health: PluginHealth, { terminal }: Machine, deps: DoctorDeps): Check[] {
  const summarise = (block: ProviderBlock, machine: readonly Check[] = []) => (_entry: PluginEntry | undefined, rows: readonly Check[]): Check[] => [providerRow(settings, block, [...machine, ...rows], deps.agentOrgPlugins.catalog())];
  return [
    ...concernSections(concernOf(health, "tracker"), summarise("tracker")),
    ...concernSections(concernOf(health, "codeHost"), summarise("codeHost")),
    ...concernSections(concernOf(health, "publisher"), summarise("publish")),
    ...concernSections(concernOf(health, "reviewer"), (entry, rows) => {
      const starts = reviewerStartsCheck(settings, deps);
      return [...(starts === null ? [] : [starts]), ...summarise("reviewer", starts === null ? [] : [starts])(entry, rows)];
    }),
    ...concernSections(concernOf(health, "exposure"), summarise("exposure", terminal)),
    ...messagingSections(health),
    ...registrySection(health),
  ];
}

/**
 * One concern's sections, each plugin under a header that names the concern, the plugin, its state and contract and where its code lives. The plugin the block names is followed by the
 * concern's provider row, which summarises its checks and the machine checks that feed the same row; a disabled one says what the board does without it. A concern with no plugin
 * is `<concern>: none`, with its provider row. A plugin that failed has its FAIL row, named and with the fix.
 */
function concernSections(concern: ConcernEntry, summary: (named: PluginEntry | undefined, rows: readonly Check[]) => Check[], extra: readonly Check[] = []): Check[] {
  const named = namedEntry(concern);
  const sections = sectionPlugins(concern).flatMap((entry) => {
    const rows = pluginRowsOf(entry);
    return under(sectionHeader(concern.label, entry), entry === named ? [...rows, ...summary(entry, rows)] : rows);
  });
  // A concern no plugin runs still has its row (the provider is none, or names a plugin the registry does not hold), whether or not another plugin of it failed.
  return named === undefined ? [...sections, ...under(`${concern.label}: none`, [...extra, ...summary(undefined, extra)])] : sections;
}

/** A plugin's own rows: the checks it reported, then the row that says it failed, unless one of the checks already says it (a key that cannot be read says why `create` threw, with its own fix). */
function pluginRowsOf(entry: PluginEntry): Check[] {
  const { failure } = entry;
  const said = failure !== null && entry.checks.some((check) => !check.ok && check.detail === failure.why);
  return [...entry.checks, ...(failure === null || said ? [] : [pluginFailed(entry.name, failure.why, failure.fix)])];
}

/**
 * The messaging section (A11-158, A11-162): what the project's `messaging` key says, and for a plugin that is on, the checks it declares, which its row summarises. Messaging is configured in
 * `project.json`'s `messaging` key (not a provider block); a key the messaging reader refuses is the row's failure.
 */
function messagingSections(health: PluginHealth): Check[] {
  const { messaging, messagingFailure } = health;
  const named = namedEntry(concernOf(health, "messaging"));
  // A key that names a plugin the registry does not hold has no entry to fail: its refusal is the row.
  const unknown = named === undefined && messagingFailure !== null && messaging.provider !== null ? [pluginFailed(messaging.provider, messagingFailure.why, messagingFailure.fix)] : [];
  return concernSections(concernOf(health, "messaging"), (_entry, rows) => {
    if (messaging.provider === null) return [ok("messaging (none)", messaging.why)];
    const { provider } = messaging;
    if (!messaging.enabled) return [ok(`messaging (${provider}, disabled)`, "disabled: nothing is sent to the chairman and nothing is asked, and its settings are kept for `atomaut plugin enable`")];
    const failing = rows.filter((check) => !check.ok);
    const name = `messaging (${provider})`;
    const where = `configured in ${messagingPlaceWords(messaging.place ?? PROJECT_MESSAGING)}`;
    return [failing.length === 0 ? ok(name, rows.length === 0 ? where : `${where}, and its checks pass`)
      : failed(name, `${where}: ${failing.map((check) => check.detail).join("; ")}`, failing[0].fix ?? "fix the check it summarises")];
  }, unknown);
}

/**
 * The sections of a host file the reader refused: its row says why, and nothing of the plugins is built but the code host's, whose rows are shown as they always were, with no provider row
 * to summarise them. The registry's refusals are still said.
 */
function hostlessSections(health: PluginHealth): Check[] {
  const codeHost = concernOf(health, "codeHost").plugins.filter((plugin) => plugin.enabled || plugin.installed);
  return [...codeHost.flatMap(pluginRowsOf), ...messagingSections(health), ...registrySection(health)];
}

/**
 * Each plugin `tickets.plugins` enables, as a worker's session gets it (A11-140): one check per entry, ok when it loads and its contract matches the host's
 * keys, else the sentence that names the mismatch. A contract row about a plugin that is not enabled belongs to no entry, so it is listed in `plugin contract`.
 * Nothing on a host file that did not parse or names no plugin, as `preflightChecks` says nothing on a host that names none. An unreadable record is not
 * checked and is no failure, since a run start is not refused by it either.
 */
function pluginChecks(settings: TicketSettings | null, plugins: PluginProblems | null): Check[] {
  if (settings === null || plugins === null) return [];
  const { states, rows } = plugins;
  const checks = states.plugins.map(({ plugin, loads, why }): Check => {
    const name = `plugin ${plugin}`;
    if (loads === false && why !== null) return failed(name, why, fixOf(why));
    if (loads !== true) return ok(name, NOT_CHECKED);
    const mismatches = rows.filter((row) => row.plugin === plugin);
    return mismatches.length === 0 ? ok(name, "loads for a worker's session, and no contract mismatch")
      : failed(name, mismatches.map((row) => row.why).join(" "), CONTRACT_FIX);
  });
  const unowned = rows.filter((row) => !settings.plugins.includes(row.plugin));
  return unowned.length === 0 ? checks : [...checks, failed("plugin contract", unowned.map((row) => row.why).join(" "), CONTRACT_FIX)];
}

/**
 * `noProject` is true only for a host file that read, parsed and was accepted, and that has the ticket-only shape (`hasTicketOnlyShape`: `tickets`, no
 * `primary`, no projects): a machine that runs only the ticket board keeps `clones` and `tickets` and installs no `gh` wrapper, which is rendered from the
 * project's `host.json`. A file that failed any step is not that: the check says why. A host with projects and no `primary` is not that either: its place row
 * shows the refusal the project readers give it.
 */
function hostCheck(deps: DoctorDeps): HostReading {
  const path = hostPathOf(deps);
  const text = textOrNull(deps, path);
  if (text === null) return { check: failed("host file", `${path} cannot be read`, "run `atomaut onboard`"), settings: null, noProject: false };
  return parsedHostCheck(deps, path, text);
}

type HostReading = { check: Check; settings: TicketSettings | null; noProject: boolean };

function parsedHostCheck(deps: DoctorDeps, path: string, text: string): HostReading {
  try {
    const parsed: unknown = JSON.parse(text);
    return acceptedHost(deps, path, parsed);
  } catch (err) {
    // A file the reader refuses may still hold old keys, which the move plans from the raw JSON, as `--fix` always did (A11-144).
    const refused = failed("host file", `${path}: ${(err as Error).message}`, `fix the field it names, or run \`atomaut onboard\``);
    return { check: withRepair(refused, deps.repairs === undefined ? undefined : aliasRepair(path)), settings: null, noProject: false };
  }
}

function acceptedHost(deps: DoctorDeps, path: string, parsed: unknown): HostReading {
  const settings = parseTicketSettings(parsed, deps.home, undefined, deps.agentOrgPlugins.catalog());
  return { check: ok("host file", `${path}: ${Object.keys(settings.clones).length} repositories`), settings, noProject: hasTicketOnlyShape(parsed) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  await doctorCommand();
}
