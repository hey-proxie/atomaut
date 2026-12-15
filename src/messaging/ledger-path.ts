/**
 * Where the messaging ledger is kept. A LEAF, `node:` IMPORTS ONLY: `selftest-state.ts` reads it for the work tick, and `state.ts` reaches the plugin registry, which row mode's
 * import closure must not (HEY-80).
 *
 * @module
 */
import { join } from "node:path";

/**
 * The ledger of the account whose home directory is `home`.
 *
 * @param home the account's home directory
 */
export function defaultLedgerPath(home: string): string {
  return join(home, ".local", "state", "agent-org", "messaging", "ledger.jsonl");
}
