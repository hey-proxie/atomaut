/** The one place a `gh` call is spawned: its time bound, the repository every call is aimed at, and the tick's GraphQL budget. */
import { type Budget, meteredRun } from "../../../gh/gh-conditional.ts";
import { rows } from "../../../plugins/rows.ts";
import { REPO } from "../../../project/project-identity.ts";
import { projectRepositoryOrRefuse } from "../../../lib/settings-root.ts";

/**
 * THE REPOSITORY THE READS ARE ABOUT, when it is not the checkout's own (#2618, child 3c of #69). `undefined` -- the primary
 * project's, and every read before a second repository existed -- runs `gh` exactly as it always ran, with no `env` option
 * added, so one declared project makes the same calls it made. Any other repository is `GH_REPO`, which `gh pr`, `gh issue`,
 * `gh label` and the `{owner}/{repo}` placeholders of `gh api` all honour, so ONE seam scopes every reader including the zero-argument
 * wrappers `main` calls, without threading a repository through thirty signatures.
 *
 * Synchronous (`execFileSync`) and restored in a `finally`, which is what makes an ambient safe: no read of one repository
 * can run while another's is set.
 */
let activeRepo: string | undefined;

/**
 * Run `read` with every `gh` call it makes aimed at `repo` (`undefined` is the checkout's own).
 */
export function inRepo<T>(repo: string | undefined, read: () => T): T {
  const outer = aimAt(repo);
  try {
    return read();
  } finally {
    activeRepo = outer;
  }
}

function aimAt(repo: string | undefined): string | undefined {
  const outer = activeRepo;
  activeRepo = repo;
  return outer;
}

/** The repository a literal-path read (`repos/<repo>/...`) asks about: the scoped one, else the checkout's own. */
export const repoNow = () => activeRepo ?? REPO;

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
 * @param args the call's arguments, as `gh` is given them
 */
export const ghCallName = (args: string[]) => args.slice(0, 2).join(" ");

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
export const ghWithin = (timeoutMs: number, { stdio, log = (line) => process.stderr.write(line) }: { stdio?: "pipe"; log?: (line: string) => void; } = {}) => {
  const launch = launcherWithin(timeoutMs, stdio);
  return (args: string[], repo = activeRepo) => {
    try {
      return launch(args, repo);
    } catch (error) {
      noteCut({ error, args, timeoutMs, log });
      throw error;
    }
  };
};

function launcherWithin(timeoutMs: number, stdio: "pipe" | undefined) {
  let started: { host: ReturnType<typeof rows>; run: (args: string[], repo?: string) => string } | undefined;
  return (args: string[], repo: string | undefined) => {
    projectRepositoryOrRefuse(repo, REPO);
    const host = rows();
    if (started?.host !== host) started = { host, run: rows().gateRun({ timeoutMs, capture: stdio === "pipe" }) };
    return started.run(args, repo);
  };
}

function noteCut({ error, args, timeoutMs, log }: { error: unknown; args: string[]; timeoutMs: number; log: (line: string) => void; }): void {
  if ((error as { code?: string })?.code === "ETIMEDOUT") {
    log(`GH CUT in ${repoNow()}: \`gh ${ghCallName(args)}\` ran past ${timeoutMs / 1000} s and was killed. That read is refused (null); the other reads go on.\n`);
  }
}

/**
 * a11ign#5169 (the wiring of #5128): THE TICK'S GRAPHQL BUDGET, held by the tick (`tick.ts` calls `holdTickBudget` when the process is the gate and
 * `gate.restConditional` is on) and charged by every GraphQL read made through `defaultRun`, `capturedRun` and `runBatch`. `null` is the flag off, or a
 * process that is not the gate (a live run, a CLI that imports this file): nothing is charged and `gh` runs as it always has.
 */
let heldBudget: Budget | null = null;

export function holdTickBudget(budget: Budget | null): void {
  heldBudget = budget;
}

/** `run`, charged to whatever budget is held WHEN IT IS CALLED, so the order in which modules load never decides whether a read is metered. */
export const metered = (run: (args: string[], repo?: string) => string) => (args: string[], repo?: string) =>
  (heldBudget === null ? run(args, repo) : meteredRun(run, heldBudget)(args, repo));

export const heldBudgetNow = (): Budget | null => heldBudget;

export const aimedRepo = (): string | undefined => activeRepo;
