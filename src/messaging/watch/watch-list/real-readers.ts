/** The real reads of the watched states, over `gh` and `systemctl` runners that make no write. */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import type { AsyncRowsRun } from "../../../plugins/contracts/code-host-rows-facts.types.ts";
import { rows } from "../../../plugins/rows.ts";
import type { Readers } from "../../placeholders.types.ts";
import { createGhReaders } from "../../placeholders/gh-readers.ts";
import { assertReadOnlyGh, assertReadOnlySystemctl } from "../../replies/reply-cli/read-only-commands.ts";
import type { ArgvAssertion, ArgvRunner, WatchReadersOptions } from "./real-readers.types.ts";

const EXEC_TIMEOUT_MS = 60_000;
const EXEC_MAX_BUFFER = 64_000_000;
const execFileAsync = promisify(execFile);

/**
 * `gh`, as the code host starts it, behind the read-only check: asked when the first call is made, not when the runner is.
 * @param argv the arguments of the `gh` call
 */
const guardedGh: AsyncRowsRun = (argv) => rows().asyncRunnerWith({ timeoutMs: EXEC_TIMEOUT_MS, maxBuffer: EXEC_MAX_BUFFER, echo: false, guard: assertReadOnlyGh })(argv);

/**
 * Returns the real reads, over `gh` and `systemctl` runners that make no write.
 * @param repository the tracker repository the GitHub reads are for, or undefined when the host has none
 * @param options what the reads use: the clock and the files
 * @param options.now the clock, in epoch milliseconds
 * @param options.files what `hostFiles` names: the fleet state files and the gate's completion record
 * @param options.files.fleet the two fleet-watch files, or none
 * @param options.files.fleet.statePath the state file `fleet-watch` writes
 * @param options.files.fleet.capturesPath the roster file that stamps every answering worker
 * @param options.files.gateRecordPath the work-tick completion record, when the host can name it
 */
export function createWatchReaders(repository: string | undefined, options: WatchReadersOptions = {}): Readers {
  const { now = Date.now, files = {} } = options;
  return createGhReaders({ gh: guardedGh, systemctl: guardedRunner("systemctl", assertReadOnlySystemctl), repo: repository, now, ...files });
}

/**
 * Returns a runner that refuses every argv a reader does not build.
 * @param file the program to run
 * @param assertRead the check that refuses an argv a reader does not build
 */
function guardedRunner(file: string, assertRead: ArgvAssertion): ArgvRunner {
  return async (argv) => {
    assertRead(argv);
    const { stdout } = await execFileAsync(file, argv, { timeout: EXEC_TIMEOUT_MS, maxBuffer: EXEC_MAX_BUFFER, encoding: "utf8" });
    return stdout;
  };
}
