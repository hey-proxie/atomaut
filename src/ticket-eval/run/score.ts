/**
 * The checks of one trial, both inside the sandbox: the required check on the builder's own tree, then what decides whether it passed, with the held-out tests put in place. A case calibrated by its
 * tests is decided by its targets and guards (`passing-run.ts`); any other by the same check again.
 * The recipe's dependency install is left out: it was done before any builder ran, and the sandbox has no registry to repeat it from.
 */
import { withoutInstall } from "../capture/code-host.ts";
import type { Accepted, Box, CheckAsk, Judged, Ran, ReadyCase, RunContext, ScoredBy } from "./run.types.ts";
import { isPassingRun } from "./scoring/passing-run.ts";
import { overlayScript, runTests } from "./scoring/test-run.ts";
import { inWall } from "./wall.ts";

/**
 * Scores what the builder left. The held-out tests are given to the sandbox only now, after the builder and everything it started has ended.
 * @param place the trial's folder
 * @param ready the case
 * @param context what starts the checks
 */
export async function score(place: Box, ready: ReadyCase, context: RunContext): Promise<Judged> {
  const command = withoutInstall(ready.input.check as string);
  const required = await checkIn(place, ready, { script: command, readable: [], context });
  const { scoring } = ready.input;
  const accepted = scoring?.method === "tests" ? await testsOf(place, ready, { scoring, context }) : await recipeOf(place, ready, context);
  const checks = { [command]: required.status === 0 };
  if (required.isTimedOut || accepted.isTimedOut) return { outcome: "timeout", reason: "the check ran past the trial's time", checks };
  return accepted.isPassed ? { outcome: "passed", reason: null, checks } : { outcome: "failed", reason: "the held-out tests did not pass", checks };
}

/** The whole check recipe on the tree in `place`, with the held-out tests of `ready` in place, started by `context`. */
async function recipeOf(place: Box, ready: ReadyCase, context: RunContext): Promise<Accepted> {
  const script = `${overlayScript(ready)} && ${withoutInstall(ready.input.check as string)}`;
  const { status, isTimedOut } = await checkIn(place, ready, { script, readable: [ready.heldOut], context });
  return { isPassed: status === 0, isTimedOut };
}

/** The tests of `ready` that the `scoring` calibrated, run on the tree in `place` by `context` and each judged by its own result. */
async function testsOf(place: Box, ready: ReadyCase, { scoring, context }: ScoredBy): Promise<Accepted> {
  const files = scoring.isWholeSuite ? [] : scoring.testFiles;
  const { run, isTimedOut } = await runTests(place, ready, { files, workers: scoring.workers, context });
  return { isPassed: isPassingRun(scoring, run), isTimedOut };
}

/** Runs `script` in the builder's `tree`, in its sandbox `wall`, reading `readable` besides, for at most the time of `input`, started by `context`. */
function checkIn({ tree, wall }: Box, { input }: ReadyCase, { script, readable, context }: CheckAsk): Promise<Ran> {
  return context.launch(inWall({ ...wall, readable: [...wall.readable, ...readable], cwd: tree }, ["/bin/sh", "-c", script], input.trialMinutes * 60_000));
}
