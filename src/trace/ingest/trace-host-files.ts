/**
 * The files a trace run reads from the host's own directories: the `gh` call ledgers of each account, and the two `prompt:session` logs beside the wake ledger.
 */
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * The `gh` call ledgers `plugins/github/wrapper/gh` writes (#3466): one per account, in the config directory the wrapper routes that account to. An account that never called has none, and the ingest says so.
 * @param home the home directory the account folders are in
 */
export const ghLedgerFiles = (home: string = homedir()) => [join(home, "workers", "gh"), join(home, "leads", "gh"), join(home, ".config", "gh")].map((directory) => join(directory, "gh-calls.tsv"));

/**
 * The two logs of `prompt:session` sends, beside the wake ledger: a delivery to an idle seat (`prompt-session.ts`, `DIRECT_RECORD_FILE`) and one queued for a busy seat (`handoff-queue.ts`,
 * `HANDOFF_QUEUE_FILE`). The names are written out here because both modules are the gate's and heavy to load; `trace-wake-outcome.test.ts` fails when either moves.
 */
export const PROMPT_LOG_FILES = ["prompt-session-direct", "prompt-session-handoffs"];
export const promptLogFiles = (cache: string) => PROMPT_LOG_FILES.map((file) => join(cache, file));
