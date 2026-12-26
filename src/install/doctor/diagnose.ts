// @ts-check
/**
 * EVERY ROW, IN THE ORDER A PERSON FIXES THEM.
 */

import type { DoctorDependencies } from "./doctor-dependencies.types.ts";
import { withRepair, ok } from "./rows/check-row.ts";
import type { Check } from "./rows/check-row.types.ts";
import { hostCheck, hostText, aliasChecks } from "./rows/host-file-rows.ts";
import { serviceChecks, autoUpdateCheck, watchdogCheck } from "./rows/service-rows.ts";
import { restartChecks } from "../restart-watch/row.ts";
import { boardFiguresWhenRunning, boardHealthChecks, loopChecks, hostHistoryChecks, drawChecks, reliabilityChecks, flakyTestsCheck } from "./rows/board-health-rows.ts";
import { standingFolderChecks } from "./rows/folder-rows.ts";
import { herdrPlaceOf, herdrRow, herdrUpkeepChecks, herdrScopeChecks } from "./rows/herdr-rows.ts";
import { pluginsOf, pluginChecks } from "./rows/claude-plugin-rows.ts";
import { placeReading, pluginHealthOf, sectionsOf } from "./provider-sections.ts";
import { terminalChecks } from "./rows/terminal-rows.ts";
import { nodeCheck, pnpmCheck, launcherCheck, chromiumChecks } from "./rows/required-program-rows.ts";
import { judgeShellCommand, shellContext } from "../shell-command/shell-command.ts";
import { toolRepair } from "./atomaut-repairs.ts";
import { uncommittedSettingsChecks, realGit } from "../settings-uncommitted.ts";
import { repositoryCloneChecks, organisationCloneCheck, cloneKeyChecks } from "./rows/clone-rows.ts";
import { originChecks } from "./rows/origin-rows.ts";
import { claudeRows } from "./doctor-claude-login.ts";
import { writerCheck } from "./rows/ticket-writer-row.ts";
import { preflightChecks } from "./rows/preflight-rows.ts";
import { uiBuildCheck } from "./rows/ui-build-row.ts";
import { PAIRING_STEPS } from "../terminal.ts";
import { updateLagCheck, drainChecks, runVersionChecks } from "./rows/installed-version-rows.ts";
import { longWaitChecks, waitDayRowsOf, spanRowsOf } from "./rows/queue-wait-rows.ts";
import { testProgramChecks } from "./doctor-test-programs.ts";
import { eventTunnelRows } from "./doctor-event-tunnel.ts";
import { hostFormatChecks } from "./rows/host-format-rows.ts";
import { unknownSettingChecks } from "./rows/unknown-setting-rows.ts";
import { hostToolChecks } from "./rows/host-tool-row.ts";

/**
 * Every check, in the order a person fixes them.
 * @param dependencies what the doctor reads from the machine
 */
export async function diagnose(dependencies: DoctorDependencies): Promise<Check[]> {
  const services = await readServices(dependencies);
  const providers = await readProviders(services, dependencies);
  return [
    ...(await hostRows(services, dependencies)),
    ...(await cloneRows(services, dependencies)),
    ...(await sessionRows(services, providers, dependencies)),
    ...boardRows(services, dependencies),
    ...uiRows(services, providers, dependencies),
    ...upkeepRows(services, dependencies),
  ];
}

type Services = Awaited<ReturnType<typeof readServices>>;
type Providers = Awaited<ReturnType<typeof readProviders>>;

async function readServices(dependencies: DoctorDependencies) {
  const { check: host, settings, noProject } = hostCheck(dependencies);
  const [launcher, herdr] = [dependencies.which("atomaut"), dependencies.which("herdr")];
  const instanceState = dependencies.serviceState("instance");
  const instance = await serviceChecks("instance", settings?.port ?? 4747, { state: instanceState, deps: dependencies });
  const boardFigures = await boardFiguresWhenRunning(instanceState, settings, dependencies);
  const herdrPlace = herdrPlaceOf(settings, instanceState, dependencies);
  const ui = await serviceChecks("ui", settings?.uiPort ?? 4748, { state: dependencies.serviceState("ui"), deps: dependencies });
  return { host, settings, noProject, launcher, herdr, instance, boardFigures, herdrPlace, ui };
}

async function readProviders({ settings, noProject }: Services, dependencies: DoctorDependencies) {
  const plugins = pluginsOf(settings, dependencies);
  const place = await placeReading({ noProject, deps: dependencies });
  const terminal = await terminalChecks(settings, dependencies);
  const health = await pluginHealthOf(settings, dependencies, place);
  const sections = sectionsOf({ settings, health, terminal, deps: dependencies });
  return { plugins, terminal, sections };
}

async function hostRows({ host, settings, launcher }: Services, dependencies: DoctorDependencies): Promise<Check[]> {
  return [
    nodeCheck(dependencies),
    pnpmCheck(dependencies),
    launcherCheck(launcher),
    shellRow(dependencies),
    ...(await hostFileRows(host, dependencies)),
    ...aliasChecks(settings, dependencies),
    ...standingFolderChecks(dependencies),
  ];
}

function shellRow(dependencies: DoctorDependencies): Check {
  const readings = shellContext(dependencies.env, dependencies.home, hostText(dependencies));
  return withRepair(judgeShellCommand(dependencies.shellCommand(), readings), toolRepair(dependencies, ["command:check", "--fix"]));
}

async function hostFileRows(host: Check, dependencies: DoctorDependencies): Promise<Check[]> {
  return [host, ...hostToolChecks(dependencies), ...(await unknownSettingChecks(dependencies)), ...(await uncommittedSettingsChecks(hostText(dependencies), dependencies.git ?? realGit)), ...hostFormatChecks(dependencies)];
}

async function cloneRows({ settings, noProject }: Services, dependencies: DoctorDependencies): Promise<Check[]> {
  return [
    ...(noProject ? [] : await repositoryCloneChecks(settings, dependencies)),
    ...organisationCloneCheck(settings, dependencies),
    ...(await originChecks(settings, dependencies)),
    ...(noProject ? [] : await cloneKeyChecks(settings, dependencies)),
  ];
}

async function sessionRows({ settings, noProject, herdr }: Services, { plugins }: Providers, dependencies: DoctorDependencies): Promise<Check[]> {
  return [
    herdrRow(herdr, dependencies),
    ...(herdr === null ? [] : herdrUpkeepChecks(dependencies)),
    ...claudeRows(dependencies),
    writerCheck(settings, plugins, dependencies),
    ...pluginChecks(settings, plugins),
    ...(await preflightChecks(settings, dependencies)),
    ...(await eventTunnelRows({ read: dependencies.eventTunnel, noProject })),
  ];
}

function boardRows({ settings, instance, boardFigures, herdrPlace }: Services, dependencies: DoctorDependencies): Check[] {
  return [
    ...instance,
    ...boardHealthChecks(settings, boardFigures, dependencies),
    ...loopChecks(settings, dependencies),
    ...hostHistoryChecks(dependencies),
    ...drawChecks(settings, dependencies),
    ...reliabilityChecks(settings, boardFigures, dependencies),
    ...herdrScopeChecks(settings, herdrPlace, dependencies),
  ];
}

function uiRows({ ui }: Services, { terminal, sections }: Providers, dependencies: DoctorDependencies): Check[] {
  return [...ui, uiBuildCheck(dependencies), ...terminal, ...sections];
}

function upkeepRows(services: Services, dependencies: DoctorDependencies): Check[] {
  return [
    ok("pairing", PAIRING_STEPS),
    autoUpdateCheck(dependencies),
    watchdogCheck(dependencies),
    ...restartChecks(dependencies),
    updateLagCheck(services.settings?.updateMaxDeferHours ?? 2, dependencies),
    ...drainChecks(dependencies),
    ...queueRows(services, dependencies),
  ];
}

function queueRows({ settings }: Services, dependencies: DoctorDependencies): Check[] {
  return [
    ...longWaitChecks(dependencies),
    ...waitDayRowsOf(dependencies),
    ...spanRowsOf(dependencies),
    ...runVersionChecks(settings, dependencies),
    ...[flakyTestsCheck(settings, dependencies)].filter((check): check is Check => check !== null),
    ...chromiumChecks(dependencies),
    ...testProgramChecks(settings?.clones ?? {}, dependencies),
  ];
}
