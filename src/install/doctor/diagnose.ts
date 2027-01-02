// @ts-check
/**
 * EVERY ROW, IN THE ORDER A PERSON FIXES THEM.
 */

import { restartChecks } from "../restart-watch/row.ts";
import { shellContext } from "../shell-command/shell-command/context.ts";
import { judgeShellCommand } from "../shell-command/shell-command/verdict.ts";
import { PAIRING_STEPS } from "../terminal.ts";
import { toolRepair } from "./atomaut-repairs.ts";
import { claudeRows } from "./doctor-claude-login.ts";
import type { DoctorDependencies } from "./doctor-dependencies.types.ts";
import { eventTunnelRows } from "./doctor-event-tunnel.ts";
import { testProgramChecks } from "./doctor-test-programs.ts";
import { placeReading, pluginHealthOf, sectionsOf } from "./provider-sections.ts";
import { boardFiguresWhenRunning, boardHealthChecks, drawChecks, flakyTestsCheck, hostHistoryChecks, loopChecks, reliabilityChecks } from "./rows/board-health-rows.ts";
import { ok, withRepair } from "./rows/check-row.ts";
import type { Check } from "./rows/check-row.types.ts";
import { pluginChecks, pluginsOf } from "./rows/claude-plugin-rows.ts";
import { cloneKeyChecks, organisationCloneCheck, repositoryCloneChecks, staleDeclarationChecks } from "./rows/clone-rows.ts";
import { standingFolderChecks } from "./rows/folder-rows.ts";
import { herdrPlaceOf, herdrRow, herdrScopeChecks, herdrUpkeepChecks } from "./rows/herdr-rows.ts";
import { aliasChecks, hostCheck, hostText } from "./rows/host-file-rows.ts";
import { hostFormatChecks } from "./rows/host-format-rows.ts";
import { hostToolChecks } from "./rows/host-tool-row.ts";
import { drainChecks, runVersionChecks, updateLagCheck } from "./rows/installed-version-rows.ts";
import { originChecks } from "./rows/origin-rows.ts";
import { preflightChecks } from "./rows/preflight-rows.ts";
import { longWaitChecks, spanRowsOf, waitDayRowsOf } from "./rows/queue-wait-rows.ts";
import { chromiumChecks, launcherCheck, nodeCheck, pnpmCheck } from "./rows/required-program-rows.ts";
import { autoUpdateCheck, serviceChecks, watchdogCheck } from "./rows/service-rows.ts";
import { terminalChecks } from "./rows/terminal-rows.ts";
import { writerCheck } from "./rows/ticket-writer-row.ts";
import { uiBuildCheck } from "./rows/ui-build-row.ts";
import { unknownSettingChecks } from "./rows/unknown-setting-rows.ts";
import { realGit, uncommittedSettingsChecks } from "./settings-uncommitted.ts";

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
    ...(noProject ? [] : await staleDeclarationChecks(settings, dependencies)),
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
