/**
 * The files a trace run reads from the host's own directories: the `gh` call ledgers of each account, and the two `prompt:session` logs beside the wake ledger.
 */
import { join } from "node:path";

export { ghLedgerFiles } from "../../gh-ledger/ledger-files.ts";

/**
 * The two logs of `prompt:session` sends, beside the wake ledger: a delivery to an idle seat (`prompt-session.ts`, `DIRECT_RECORD_FILE`) and one queued for a busy seat (`handoff-queue.ts`,
 * `HANDOFF_QUEUE_FILE`). The names are written out here because both modules are the gate's and heavy to load; `trace-wake-outcome.test.ts` fails when either moves.
 */
export const PROMPT_LOG_FILES = ["prompt-session-direct", "prompt-session-handoffs"];
export const promptLogFiles = (cache: string) => PROMPT_LOG_FILES.map((file) => join(cache, file));
