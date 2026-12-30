/**
 * Where the messaging ledger is kept. A LEAF, of `node:` imports and the light readers of the host file only: `selftest-state.ts` reads it for the work tick, and `state.ts` reaches the plugin registry, which row mode's
 * import closure must not (HEY-80).
 *
 * @module
 */
import { join } from "node:path";

import { messagingHostFilePath } from "../../install/paths.ts";
import { stateDirectoryOfHostFile } from "../../ticket-mode/jobserver/ticket-state-directory.ts";

/**
 * The state directory the messaging files of the account at `home` are under: the `stateDir` of the host file that owns the messaging state ({@link messagingHostFilePath}), else the default.
 * `environment` has no default on purpose: a caller that forgot it would read another host's file, or none.
 *
 * @param home the account's home directory
 * @param environment the environment, which may name the host file
 */
export const messagingStateDirectory = (home: string, environment: Readonly<Record<string, string | undefined>>): string =>
  stateDirectoryOfHostFile(messagingHostFilePath(environment, home), home);

/**
 * The ledger of the account whose home directory is `home`.
 *
 * @param home the account's home directory
 * @param environment the environment, which may name the host file
 */
export function defaultLedgerPath(home: string, environment: Readonly<Record<string, string | undefined>>): string {
  return join(messagingStateDirectory(home, environment), "messaging", "ledger.jsonl");
}
