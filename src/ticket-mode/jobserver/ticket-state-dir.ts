// @ts-check
/**
 * Where ticket mode keeps its state, and so where the jobserver's socket is. A leaf, apart from `settings.ts`, so the trace jobs find the board's socket without loading ticket mode's settings (HEY-249): row mode imports
 * the trace, and may not reach those.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { attempt } from "../../lib/attempt.ts";

/** The variable that names the host file. */
export const HOST_FILE_ENV = "ATOMAUT_HOST";
/** The variable the pool gives a run its host file in, ahead of the host's own. */
export const RUN_HOST_FILE_ENV = "ATOMAUT_TICKET_HOST";

/** The state directory of a host file that names none, under `home`. */
export const defaultTicketStateDir = (home: string): string => join(home, ".local", "state", "atomaut");

/** The state directory of the host file `env` names (a run's, else the host's own, else the one under `home`); the default for a file that cannot be read, which the board's silence then shows. */
export function ticketStateDirOf(env: Readonly<Record<string, string | undefined>>, home: string = homedir()): string {
  const file = env[RUN_HOST_FILE_ENV] || hostFilePath(env, home);
  const read = attempt(() => (JSON.parse(readFileSync(file, "utf8")) as { stateDir?: unknown } | null)?.stateDir);
  return read.ok && typeof read.value === "string" ? read.value : defaultTicketStateDir(home);
}

/** The host file settings are read from: the one `$ATOMAUT_HOST` names in `env`, or `.atomaut/host.json` under `home` when it is unset or empty. */
export function hostFilePath(env: Readonly<Record<string, string | undefined>> = process.env, home: string = homedir()): string {
  return env[HOST_FILE_ENV] || join(home, ".atomaut", "host.json");
}
