/** Where the self-test keeps its own ledger, so that its made-up message is never counted as one of the chairman's. */
import { dirname, join } from "node:path";

import { defaultLedgerPath } from "../ledger/ledger-path.ts";

const SELFTEST_LEDGER_FILE = "selftest-ledger.jsonl";

/**
 * The self-test's ledger, beside the messaging ledger of the account at `home`.
 * @param home the account's home directory
 * @param environment the environment, which may name the host file
 */
export function selftestLedgerPath(home: string, environment: Readonly<Record<string, string | undefined>>): string {
  return join(dirname(defaultLedgerPath(home, environment)), SELFTEST_LEDGER_FILE);
}
