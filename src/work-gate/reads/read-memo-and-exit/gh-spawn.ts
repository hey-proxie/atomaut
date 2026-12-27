/** The one place a `gh` call is spawned, with its time bound. */
import { rows } from "../../../plugins/rows.ts";
import { REPO } from "../../../project/project-identity.ts";
import { projectRepositoryOrRefuse } from "../../../lib/state-files/settings-root.ts";
import type { CodedError, CutCall, GhWithinOptions, StartedRunner } from "./gh-spawn.types.ts";

/**
 * THE MOST ONE `gh` MAY TAKE before the gate cuts it (#3737). Without a bound a `gh` that never returned held the whole tick until `TimeoutStartSec=600`
 * killed it, and `systemctlRun` and `herdrRun` already carry one. The same 30 s as `wake.ts`'s `defaultGh`, so a `gh` is cut at one time wherever it runs.
 *
 * DERIVED, NOT TYPED, AND THE LEDGER HAS NO DURATION COLUMN (`plugins/github/wrapper/gh` writes a call's end second, no more), so the slowest single call is read as the
 * longest gap between consecutive `work-gate.ts` calls inside one run, which holds a call's time and the gate's own between calls, so it can only overstate.
 * Measured 2026-10-06 over the workers' and leads' ledgers (1,396 gate calls, 17:22Z to 19:27Z and from 00:35Z): within a run the gaps ran 0 to 10 s, and two
 * gaps (28 s, 42 s) cannot be told from the quiet between two runs. So 10 s is the slowest call the ledger shows, 42 s the most it could be, and 30 s is three
 * times the first and under the gate's own 40.6 s (measured 2026-10-05) for all of its 17 `pr list` reads.
 */
export const GH_READ_TIMEOUT_MS = 30_000;

/**
 * The two words a `gh` call is named by in the ledger and in a line: `pr list`, `api repos/o/r/issues`. A body, a query or a token is never among them.
 * @param commandArguments the call's arguments, as `gh` is given them
 */
export const ghCallName = (commandArguments: string[]) => commandArguments.slice(0, 2).join(" ");

/**
 * `gh`, run to completion or cut at `timeoutMs`. A call that hits the bound is TOLD (naming the subcommand) and then thrown as `execFileSync` throws it
 * (`code: "ETIMEDOUT"`), which is a refusal every reader already turns into `null` for ITS lane and nobody else's: nothing new is thrown. `SIGKILL`, because a
 * `gh` that has hung is not one that answers a polite request.
 * The code host is asked when the first call is made, not when the runner is built, because the runner is built as this file loads and a program that imports it must ask no host until it reads.
 * The runner is made again when the code host is another one (a test that substitutes the host, an activation that came after the first read).
 *
 * @param timeoutMs how long a call may run before it is cut
 * @param [how] `stdio: "pipe"` captures `gh`'s stderr on the error instead of inheriting it; `log` is where the cut is told
 * @param how.stdio whether `gh`'s stderr is captured on the error instead of inherited
 * @param how.log where the cut is told
 */
export const ghWithin = (timeoutMs: number, { stdio, log = (line) => process.stderr.write(line) }: GhWithinOptions = {}) => {
  const launch = launcherWithin(timeoutMs, stdio);
  return (commandArguments: string[], repository?: string) => {
    try {
      return launch(commandArguments, repository);
    } catch (error) {
      noteCut({ error, commandArguments, repository, timeoutMs, log });
      throw error;
    }
  };
};

function launcherWithin(timeoutMs: number, stdio: "pipe" | undefined) {
  let started: StartedRunner | undefined;
  return (commandArguments: string[], repository: string | undefined) => {
    projectRepositoryOrRefuse(repository, REPO);
    const host = rows();
    if (started?.host !== host) started = { host, run: rows().gateRun({ timeoutMs, capture: stdio === "pipe" }) };
    return started.run(commandArguments, repository);
  };
}

function noteCut({ error, commandArguments, repository, timeoutMs, log }: CutCall): void {
  if ((error as CodedError)?.code === "ETIMEDOUT") {
    log(`GH CUT in ${repository ?? REPO}: \`gh ${ghCallName(commandArguments)}\` ran past ${timeoutMs / 1000} s and was killed. That read is refused (null); the other reads go on.\n`);
  }
}
