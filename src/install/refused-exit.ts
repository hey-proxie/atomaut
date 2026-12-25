/**
 * module: the exit status of a refused start, and how launchd is told not to restart one (HEY-71, HEY-123)
 *
 * A REFUSAL IS EXIT 2: a start that a restart cannot mend. The systemd unit of a tool daemon stops on it (`RestartPreventExitStatus=2`). launchd has no such setting: the one way to not restart a refusal
 * is to exit 0 on it, since `KeepAlive { SuccessfulExit = false }` restarts only a non-zero exit. So the plist of every tool daemon sets {@link REFUSED_EXIT_ENV} to `0`, and `bin.ts`, the process launchd
 * watches, maps the exit. It applies the rule once and never hands the variable on: a worker the instance started runs `atomaut` commands, and their refusals must stay refusals.
 *
 * THIS FILE IMPORTS NOTHING: `bin.ts` loads it, and `bin.ts` must work in a directory that holds no project.
 */

import type { ExitVerdict } from "./refused-exit.types.ts";

/** The exit status of a refusal: a host file that does not parse, a port in use. A crash or a failure exits with another, and is restarted. */
export const REFUSED_EXIT = 2;

/** The variable a tool daemon's plist sets to `0`. The systemd units, the interval jobs and a hand run do not set it. */
export const REFUSED_EXIT_ENV = "ATOMAUT_REFUSED_EXIT";

const isUnderLaunchd = (environment: NodeJS.ProcessEnv): boolean => environment[REFUSED_EXIT_ENV] === "0";

/**
 * What `atomaut <command>` (`command`), whose program exited `code`, exits with in the environment `env`: 0 for a refusal under launchd, `code` otherwise. PURE.
 * @param command the command whose program exited
 * @param code the code the program exited with
 * @param environment the environment the program runs with
 */
export function launchdExit(command: string, code: number, environment: NodeJS.ProcessEnv): ExitVerdict {
  if (code !== REFUSED_EXIT || !isUnderLaunchd(environment)) return { code, line: null };
  return { code: 0, line: `atomaut ${command}: refused (exit ${REFUSED_EXIT}); exiting 0 so launchd does not restart a refusal` };
}

/**
 * `env` as `bin.ts` hands it to its program: without the variable when this process applies its rule, `env` itself otherwise. PURE.
 * @param environment the environment the program runs with
 */
export function withoutRefusedExit(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (!isUnderLaunchd(environment)) return environment;
  return Object.fromEntries(Object.entries(environment).filter(([key]) => key !== REFUSED_EXIT_ENV));
}
