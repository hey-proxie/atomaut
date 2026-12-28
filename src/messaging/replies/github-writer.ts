import type { AsyncRowsRun } from "../../plugins/contracts/code-host-rows-facts.types.ts";
import { rows } from "../../plugins/row-mode.ts";
import type { GithubWriter } from "../answers.types.ts";
import type { GhRunOptions } from "./index.types.ts";

const GH_TIMEOUT_MS = 60_000;
const GH_MAX_BUFFER = 64_000_000;

/**
 * The code host's own runner, behind the bound and the buffer; a non-zero exit rejects, with `stderr` on the error. Asked when the first call is made, not when the writer is. `rows` is `row-mode.ts`'s and not `rows.ts`'s, so that loading this module also finds the code host in the checkout's host file when `$ATOMAUT_HOST` names none.
 * @param argv the arguments of the `gh` call
 */
const runGh: AsyncRowsRun = (argv) => rows().asyncRunnerWith({ timeoutMs: GH_TIMEOUT_MS, maxBuffer: GH_MAX_BUFFER, echo: false })(argv);

/**
 * The writer the answers use, over the code host's own row calls. It is the only module of `src/messaging/` that writes to GitHub, so the read-only allowlist of `watch.ts` stays as it was.
 * The account is the unit's, never the person's: `gh` takes its account from the process's environment (`listen.ts` refuses to start where none is declared), and nothing here chooses one.
 * Every call is one REST shape on the core pool: `gh api` does the platform's own paging and escaping, so nothing builds a query string, a JSON body or a page loop.
 * `readRow` reads every comment: `gh issue list` returns the OLDEST hundred and `latestBrief` needs the NEWEST, so a row past 100 comments would be answered against a stale brief, and `--paginate` follows the `Link` header to the end.
 * `removeLabel` resolves when the label is already absent (a resumed answer repeats it): GitHub says `Label does not exist` with a 404, and only that message is taken as done. Any other failure, a 404 for a missing row included, is thrown for `answers.ts` to record.
 * @param options what the writer's calls run through
 * @param options.run the runner that starts `gh`; a test of the plugin injects one that records argv
 */
export function createGithubWriter({ run = runGh }: GhRunOptions = {}): GithubWriter {
  return {
    readRow: async (row) => rows().readRowAsync({ ...row, run }),
    comment: async (row, body) => rows().commentOnRowAsync({ ...row, body, run }),
    removeLabel: async (row, label) => rows().removeLabelAsync({ ...row, label, run }),
    addLabel: async (row, label) => rows().addLabelAsync({ ...row, label, run }),
  };
}
