/**
 * A LONG-RUNNING SERVICE THAT STILL RUNS OTHER CODE THAN THE INSTALLED TOOL IS RESTARTED ONTO IT (HEY-110, A11-588).
 *
 * A service keeps the process it started. `a11ign-event-tunnel.service` restarted about 129,000 times because its unit ran host.json's `tool`, a checkout frozen at v0.277.0 whose
 * `host-exposure.ts` refuses the instance's host file; the four receivers on the same host stayed on that checkout for as long as nobody restarted them. Rewriting the units (`runningToolOf`)
 * moves the NEXT start, and the unattended install does not restart a running long-running service whose unit text was already current. So this reads where each one runs, and restarts the
 * one that runs somewhere else.
 *
 * DECIDED BY THE PROCESS'S WORKING DIRECTORY, NOT BY A UNIT'S TEXT: `/proc/<MainPID>/cwd` is where the code the process runs is. A process started through `current` has the version folder's real
 * path, so it is compared with `realpath(current)`. A directory that no longer exists (`/x (deleted)`) is not the target either, and its process runs code that is gone from the disk.
 *
 * WHAT IT NEVER DOES: restart anything on a host that has no installed tool (nothing to move onto), or whose host.json names no `tool` (its services run the project's checkout, which is never
 * `current`, so each of them would be restarted on every pass). A unit with no main process (MainPID 0: stopped, or a oneshot that stays active) is skipped, and a unit that is not installed is not
 * asked about. The reads are `systemctl show` and `/proc`, through seams of their own (`systemctlRead`, `cwdOf`), so the pass keeps its promise that it runs no `systemctl` that changes
 * anything on a host that is current.
 */
import { existsSync, readlinkSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { installedToolLink, toolDirectory } from "../install/tool-copy/tool-versions.ts";
import { startAfresh } from "./forget-failures.ts";
import { isLongRunning, type HostConfig } from "./shipped-unit-texts-and-declarations.ts";

/** What the restart is given: the host, where the units are installed, and the seams that read the manager and `/proc` or change the manager's state. */
export type RestartDeps = Readonly<{
  host: HostConfig;
  env: NodeJS.ProcessEnv;
  prefix: string;
  installedDir: string;
  /** Changes the manager's state (`try-restart`). */
  systemctl: (args: string[]) => string;
  /** Only reads it (`show`). */
  systemctlRead: (args: string[]) => string;
  /** Where the process `pid` runs: the target of `/proc/<pid>/cwd`. */
  cwdOf?: (pid: number) => string;
  realpath?: (path: string) => string;
  exists?: (path: string) => boolean;
  out?: (line: string) => void;
  err?: (line: string) => void;
}>;

const processCwd = (pid: number): string => readlinkSync(`/proc/${pid}/cwd`);
const toStdout = (line: string): void => { process.stdout.write(line); };
const toStderr = (line: string): void => { process.stderr.write(line); };

/**
 * Restart each installed long-running service of `units` whose main process runs other code than the installed tool's `current`, and say `restarted <unit>: it ran <dir>, not <target>` for each.
 * A unit that cannot be checked is said (`COULD NOT CHECK <unit>: <reason>`) and the next is still checked. `units` are the units the release ships, `deps` place the host and the seams, and
 * the units it restarted are the return.
 */
export function restartStaleLongRunning(units: readonly string[], deps: RestartDeps): string[] {
  const target = targetOf(deps);
  if (target === null) return [];
  const installed = units.filter((unit) => isLongRunning(unit, deps.prefix) && (deps.exists ?? existsSync)(join(deps.installedDir, unit)));
  return installed.filter((unit) => restartedWhenStale(unit, target, deps));
}

/** The real path of the installed tool's `current` link, or null when there is nothing to restart onto: no link, or a host that names no `tool` (its services run the project's checkout). `deps` place the host. */
function targetOf(deps: RestartDeps): string | null {
  if (deps.host.tool === undefined) return null;
  const current = installedToolLink(toolDirectory(deps.env, deps.host.home));
  return current === null ? null : (deps.realpath ?? realpathSync)(current);
}

/** Whether `unit` was restarted onto `target`, with `deps` as the seams. A failure to check it is said and is not a restart. */
function restartedWhenStale(unit: string, target: string, deps: RestartDeps): boolean {
  try {
    return restartIfStale(unit, target, deps);
  } catch (error) {
    (deps.err ?? toStderr)(`COULD NOT CHECK ${unit}: ${String((error as Error)?.message ?? error)}\n`);
    return false;
  }
}

/** Restarts `unit` when its main process runs somewhere other than `target`; says so, and answers whether it did. The seams are the `systemctl`, `systemctlRead`, `cwdOf` and `out` of `deps`. */
function restartIfStale(unit: string, target: string, { systemctl, systemctlRead, cwdOf = processCwd, out = toStdout }: RestartDeps): boolean {
  const pid = Number(systemctlRead(["show", "-p", "MainPID", "--value", unit]).trim());
  if (!Number.isInteger(pid) || pid <= 0) return false;
  const ran = cwdOf(pid);
  if (ran === target) return false;
  startAfresh(["try-restart"], unit, systemctl);
  out(`restarted ${unit}: it ran ${ran}, not ${target}\n`);
  return true;
}
