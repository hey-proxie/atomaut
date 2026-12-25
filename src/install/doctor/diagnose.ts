// @ts-check
/**
 * EVERY ROW, IN THE ORDER A PERSON FIXES THEM.
 */

import type { DoctorDeps } from "./doctor-deps.ts";
import { type Check, withRepair, ok } from "./rows/check-row.ts";
import { hostCheck, hostText, aliasChecks } from "./rows/host-file-rows.ts";
import { hostFormatChecks } from "./rows/host-format-rows.ts";
import { unknownSettingChecks } from "./rows/unknown-setting-rows.ts";
import { hostToolChecks } from "./rows/host-tool-row.ts";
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

/**
 * Every check, in the order a person fixes them.
 * @param deps what the doctor reads from the machine
 */
export async function diagnose(deps: DoctorDeps): Promise<Check[]> {
  const services = await readServices(deps);
  const providers = await readProviders(services, deps);
  return [
    ...(await hostRows(services, deps)),
    ...(await cloneRows(services, deps)),
    ...(await sessionRows(services, providers, deps)),
    ...boardRows(services, deps),
    ...uiRows(services, providers, deps),
    ...upkeepRows(services, deps),
  ];
}

type Services = Awaited<ReturnType<typeof readServices>>;
type Providers = Awaited<ReturnType<typeof readProviders>>;

async function readServices(deps: DoctorDeps) {
  const { check: host, settings, noProject } = hostCheck(deps);
  const [launcher, herdr] = [deps.which("atomaut"), deps.which("herdr")];
  const instanceState = deps.serviceState("instance");
  const instance = await serviceChecks("instance", settings?.port ?? 4747, { state: instanceState, deps });
  const boardFigures = await boardFiguresWhenRunning(instanceState, settings, deps);
  const herdrPlace = herdrPlaceOf(settings, instanceState, deps);
  const ui = await serviceChecks("ui", settings?.uiPort ?? 4748, { state: deps.serviceState("ui"), deps });
  return { host, settings, noProject, launcher, herdr, instance, boardFigures, herdrPlace, ui };
}

async function readProviders({ settings, noProject }: Services, deps: DoctorDeps) {
  const plugins = pluginsOf(settings, deps);
  const place = await placeReading({ noProject, deps });
  const terminal = await terminalChecks(settings, deps);
  const health = await pluginHealthOf(settings, deps, place);
  const sections = sectionsOf({ settings, health, terminal, deps });
  return { plugins, terminal, sections };
}

async function hostRows({ host, settings, launcher }: Services, deps: DoctorDeps): Promise<Check[]> {
  return [
    nodeCheck(deps),
    pnpmCheck(deps),
    launcherCheck(launcher),
    withRepair(judgeShellCommand(deps.shellCommand(), shellContext(deps.env, deps.home, hostText(deps))), toolRepair(deps, ["command:check", "--fix"])),
    ...(await hostFileRows(host, deps)),
    ...aliasChecks(settings, deps),
    ...standingFolderChecks(deps),
  ];
}

async function hostFileRows(host: Check, deps: DoctorDeps): Promise<Check[]> {
  return [host, ...hostToolChecks(deps), ...(await unknownSettingChecks(deps)), ...(await uncommittedSettingsChecks(hostText(deps), deps.git ?? realGit)), ...hostFormatChecks(deps)];
}

async function cloneRows({ settings, noProject }: Services, deps: DoctorDeps): Promise<Check[]> {
  return [
    ...(noProject ? [] : await repositoryCloneChecks(settings, deps)),
    ...organisationCloneCheck(settings, deps),
    ...(await originChecks(settings, deps)),
    ...(noProject ? [] : await cloneKeyChecks(settings, deps)),
  ];
}

async function sessionRows({ settings, noProject, herdr }: Services, { plugins }: Providers, deps: DoctorDeps): Promise<Check[]> {
  return [
    herdrRow(herdr, deps),
    ...(herdr === null ? [] : herdrUpkeepChecks(deps)),
    ...claudeRows(deps),
    writerCheck(settings, plugins, deps),
    ...pluginChecks(settings, plugins),
    ...(await preflightChecks(settings, deps)),
    ...(await eventTunnelRows({ read: deps.eventTunnel, noProject })),
  ];
}

function boardRows({ settings, instance, boardFigures, herdrPlace }: Services, deps: DoctorDeps): Check[] {
  return [
    ...instance,
    ...boardHealthChecks(settings, boardFigures, deps),
    ...loopChecks(settings, deps),
    ...hostHistoryChecks(deps),
    ...drawChecks(settings, deps),
    ...reliabilityChecks(settings, boardFigures, deps),
    ...herdrScopeChecks(settings, herdrPlace, deps),
  ];
}

function uiRows({ ui }: Services, { terminal, sections }: Providers, deps: DoctorDeps): Check[] {
  return [...ui, uiBuildCheck(deps), ...terminal, ...sections];
}

function upkeepRows(services: Services, deps: DoctorDeps): Check[] {
  return [
    ok("pairing", PAIRING_STEPS),
    autoUpdateCheck(deps),
    watchdogCheck(deps),
    ...restartChecks(deps),
    updateLagCheck(services.settings?.updateMaxDeferHours ?? 2, deps),
    ...drainChecks(deps),
    ...queueRows(services, deps),
  ];
}

function queueRows({ settings }: Services, deps: DoctorDeps): Check[] {
  return [
    ...longWaitChecks(deps),
    ...waitDayRowsOf(deps),
    ...spanRowsOf(deps),
    ...runVersionChecks(settings, deps),
    ...[flakyTestsCheck(settings, deps)].filter((check): check is Check => check !== null),
    ...chromiumChecks(deps),
    ...testProgramChecks(settings?.clones ?? {}, deps),
  ];
}
