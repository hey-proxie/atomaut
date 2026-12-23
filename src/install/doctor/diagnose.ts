// @ts-check
/**
 * EVERY ROW, IN THE ORDER A PERSON FIXES THEM.
 */

import type { DoctorDeps } from "./doctor-deps.ts";
import { type Check, withRepair, ok } from "./check-row.ts";
import { hostCheck, hostText, aliasChecks } from "./host-file-rows.ts";
import { serviceChecks, autoUpdateCheck, watchdogCheck } from "./service-rows.ts";
import { boardFiguresWhenRunning, boardHealthChecks, loopChecks, hostHistoryChecks, drawChecks, reliabilityChecks, flakyTestsCheck } from "./board-health-rows.ts";
import { herdrPlaceOf, herdrRow, herdrUpkeepChecks, herdrScopeChecks } from "./herdr-rows.ts";
import { pluginsOf, pluginChecks } from "./claude-plugin-rows.ts";
import { placeReading, pluginHealthOf, sectionsOf } from "./provider-sections.ts";
import { terminalChecks } from "./terminal-rows.ts";
import { nodeCheck, pnpmCheck, launcherCheck, chromiumChecks } from "./required-program-rows.ts";
import { judgeShellCommand, shellContext } from "../shell-command.ts";
import { toolRepair } from "./atomaut-repairs.ts";
import { uncommittedSettingsChecks, realGit } from "../settings-uncommitted.ts";
import { repositoryCloneChecks, organisationCloneCheck, cloneKeyChecks } from "./clone-rows.ts";
import { claudeRows } from "../doctor-claude-login.ts";
import { writerCheck } from "./ticket-writer-row.ts";
import { preflightChecks } from "./preflight-rows.ts";
import { uiBuildCheck } from "./ui-build-row.ts";
import { PAIRING_STEPS } from "../terminal.ts";
import { updateLagCheck, drainChecks, runVersionChecks } from "./installed-version-rows.ts";
import { longWaitChecks, waitDayRowsOf, spanRowsOf } from "./queue-wait-rows.ts";
import { testProgramChecks } from "../doctor-test-programs.ts";
import { eventTunnelRows } from "../doctor-event-tunnel.ts";

/**
 * Every check, in the order a person fixes them.
 * @param deps what the doctor reads from the machine
 */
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
    ...await eventTunnelRows({ read: deps.eventTunnel, noProject }),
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
    ...sections,
    ok("pairing", PAIRING_STEPS),
    autoUpdateCheck(deps),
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
