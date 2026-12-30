// @ts-check
/**
 * Where ticket mode keeps its state, and so where the jobserver's socket is. A leaf, apart from `settings.ts`, so the trace jobs find the board's socket without loading ticket mode's settings (HEY-249): row mode imports
 * the trace, and may not reach those.
 * It is also where every other reader learns a host file's `stateDir` (messaging, a plugin's files, the live-folder guard: HEY-600), so it stays a leaf.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

import { defaultStateDirectory } from "../../host/default-state-directory.ts";
import { attempt } from "../../lib/attempt.ts";
import type { HostFileRecord } from "./ticket-state-directory.types.ts";

/** The variable that names the host file. */
export const HOST_FILE_ENV = "ATOMAUT_HOST";
/** The variable the pool gives a run its host file in, ahead of the host's own. */
export const RUN_HOST_FILE_ENV = "ATOMAUT_TICKET_HOST";

/** The state directory of the host file `environment` names (a run's, else the host's own, else the one under `home`); the default for a file that cannot be read, which the board's silence then shows. */
export function ticketStateDirectoryOf(environment: Readonly<Record<string, string | undefined>>, home: string = homedir()): string {
  return stateDirectoryOfHostFile(environment[RUN_HOST_FILE_ENV] || hostFilePath(environment, home), home);
}

/** The state directory of the host file at `hostPath`: the one it declares, else the default under `home`. */
export const stateDirectoryOfHostFile = (hostPath: string, home: string): string => declaredStateDirectory(hostPath) ?? defaultStateDirectory(home);

/** The `stateDir` the host file at `hostPath` declares, when it is an absolute path: a relative one is refused by ticket mode's settings, so no board runs on it. None for a file that cannot be read. */
export function declaredStateDirectory(hostPath: string): string | undefined {
  const read = attempt(() => stateDirectoryIn(readFileSync(hostPath, "utf8")));
  return read.ok && typeof read.value === "string" && isAbsolute(read.value) ? read.value : undefined;
}

/** The `stateDir` value of the host file whose text is `text`. */
const stateDirectoryIn = (text: string): unknown => (JSON.parse(text) as HostFileRecord | null)?.stateDir;

/** The host file settings are read from: the one `$ATOMAUT_HOST` names in `environment`, or `.atomaut/host.json` under `home` when it is unset or empty. */
export function hostFilePath(environment: Readonly<Record<string, string | undefined>> = process.env, home: string = homedir()): string {
  return environment[HOST_FILE_ENV] || join(home, ".atomaut", "host.json");
}
