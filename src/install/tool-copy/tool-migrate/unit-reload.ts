/** Telling the service manager of rewritten units: systemd reads them again, and a loaded launchd job is loaded again. */
import { attempt } from "../../../lib/attempt.ts";
import type { Warn } from "../../migration/index.types.ts";
import type { ServiceDependencies } from "../../service.ts";
import { didReloadRewrittenLaunchd, resetFailed } from "../../service.ts";
import type { LaunchdReloading, Rewriting, Rewritten } from "./unit-rewrite.types.ts";

/** Tell the service manager of the units in `changed`; `how` gives the platform, the entry they now run through and where warnings go. @returns the lines to say */
export function reloadRewrittenUnits(changed: readonly Rewritten[], how: Rewriting): string[] {
  const { entry, services } = how;
  if (services.platform === "linux") reloadSystemd(changed, services, how.warn);
  const rewrote = `rewrote ${changed.map(({ unit }) => unit.id).join(", ")} to run through ${entry}`;
  return services.platform === "darwin" ? [rewrote, ...reloadLaunchdJobs(changed, how)] : [rewrote];
}

/**
 * Tell systemd of the units in `changed`, through `services`. The auto-update timer is restarted to take its new cadence, and a rewritten terminal that runs is restarted: it is not one of the services
 * `update` restarts, so it would keep the program it was loaded with (HEY-78). A reload systemd refuses is said on `warn`.
 */
function reloadSystemd(changed: readonly Rewritten[], services: ServiceDependencies, warn: Warn): void {
  reloadSystemdManager(services, warn);
  if (changed.some(({ unit }) => unit.interval)) tryRestart("atomaut-auto-update.timer", services);
  for (const { name, unit } of changed) {
    if (name === "terminal") tryRestart(unit.id, services);
  }
}

/** Tell systemd to read its unit files again, through `services`; a refusal is said on `warn`. */
export function reloadSystemdManager(services: ServiceDependencies, warn: Warn): void {
  const { status, stderr } = services.run("systemctl", ["--user", "daemon-reload"]);
  if (status !== 0) warn(`atomaut update: systemd was not told to reload its units: ${stderr.trim()}`);
}

/** Restart `unit` through `services` when it runs, its failures forgotten first, so that its restart limit does not refuse it (HEY-296). */
function tryRestart(unit: string, services: ServiceDependencies): void {
  resetFailed(unit, services);
  services.run("systemctl", ["--user", "try-restart", unit]);
}

/**
 * A launchd job holds the plist it was loaded with, so each rewritten job that is loaded is loaded again from the new one (A11-266): left alone, it would keep running the checkout or the folder it was
 * loaded for, and an auto-update job on old code does the updates. The auto-update job that is running THIS update is not booted out, because that kills the update in flight: it is said on `warn`
 * instead, and `atomaut start auto-update` loads it. A job launchd refuses to load again is said on `warn` too, and the others go on. The plist on disk is already current, so a later update finds nothing to rewrite and loads nothing.
 * @param changed the rewritten units, each with the service it runs
 * @param how the environment, the services and where warnings go
 * @param how.env the updater's environment, which names the job running this update
 * @param how.services the service seams the jobs are loaded through
 * @param how.warn where warnings go
 * @returns the lines to say
 */
function reloadLaunchdJobs(changed: readonly Rewritten[], { env, services, warn }: LaunchdReloading): string[] {
  const lines: string[] = [];
  for (const { name, unit } of changed) {
    if (unit.id === env.XPC_SERVICE_NAME) {
      warn(`atomaut update: ${unit.id} is the job running this update, so it was not loaded again and still runs the code it was loaded with. Run \`atomaut start ${name}\` to load the plist just written.`);
      continue;
    }
    if (didReloadJob({ name, unit }, services, warn)) lines.push(`loaded ${unit.id} again from its new plist`);
  }
  return lines;
}

/**
 * Loads the rewritten job (`name`'s `unit`) again through `services`. A job launchd would not load again must not stop the update half-done: its refusal, which names the command that fixes it by hand, is
 * said on `warn`. @returns whether it was loaded again
 */
function didReloadJob({ name, unit }: Rewritten, services: ServiceDependencies, warn: Warn): boolean {
  const reloaded = attempt(() => didReloadRewrittenLaunchd(name, unit, services));
  if (!reloaded.ok) warn(`atomaut update: ${unit.id} was not loaded again: ${(reloaded.error as Error).message}`);
  return reloaded.ok && reloaded.value;
}
