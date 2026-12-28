// @ts-check
/**
 * Where ticket mode keeps its state, and so where the jobserver's socket is. A leaf, apart from `settings.ts`, so the trace jobs find the board's socket without loading ticket mode's settings (HEY-249): row mode imports
 * the trace, and may not reach those.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { attempt } from "../../lib/attempt.ts";
import type { HostFileRecord } from "./ticket-state-directory.types.ts";

/** The variable that names the host file. */
export const HOST_FILE_ENV = "ATOMAUT_HOST";
/** The variable the pool gives a run its host file in, ahead of the host's own. */
export const RUN_HOST_FILE_ENV = "ATOMAUT_TICKET_HOST";

/** The state directory of a host file that names none, under `home`. */
export const defaultTicketStateDirectory = (home: string): string => join(home, ".local", "state", "atomaut");

/** The state directory of the host file `environment` names (a run's, else the host's own, else the one under `home`); the default for a file that cannot be read, which the board's silence then shows. */
export function ticketStateDirectoryOf(environment: Readonly<Record<string, string | undefined>>, home: string = homedir()): string {
  const file = environment[RUN_HOST_FILE_ENV] || hostFilePath(environment, home);
  const read = attempt(() => (JSON.parse(readFileSync(file, "utf8")) as HostFileRecord)?.stateDir);
  return read.ok && typeof read.value === "string" ? read.value : defaultTicketStateDirectory(home);
}

/** The host file settings are read from: the one `$ATOMAUT_HOST` names in `environment`, or `.atomaut/host.json` under `home` when it is unset or empty. */
export function hostFilePath(environment: Readonly<Record<string, string | undefined>> = process.env, home: string = homedir()): string {
  return environment[HOST_FILE_ENV] || join(home, ".atomaut", "host.json");
}
