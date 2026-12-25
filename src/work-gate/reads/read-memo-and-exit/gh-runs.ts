/** The `run` functions that stand for `gh`, and the marks that tell which of them read the checkout's own repository. */
import type { GhRunInRepository } from "../../index.types.ts";
import { memoised } from "./read-memo.ts";
import { GH_READ_TIMEOUT_MS, ghWithin, metered } from "./gh-spawn.ts";

/** @param [repo] the repository to aim at; the ambient one when omitted */
export const defaultRun = memoised(metered(ghWithin(GH_READ_TIMEOUT_MS)));

/**
 * a11ign#5169 (the reviewer's finding on agent-org#1108): WHICH `run` STANDS FOR `gh`. The conditional reads are for the gate's own `gh`, and a test's `run` must
 * never be given a REST read it did not make; but the gate's reads reach `readPrs` and `readOpenRows` through WRAPPERS (the first wave's rehearsal and replay,
 * a lane's aim), so `run === defaultRun` is false for every production read and the flag would have selected nothing. A wrapper made of a run that stands for `gh`
 * stands for it too (`standingFor`); one made of anything else does not.
 */
const standsForGh = new WeakSet<object>([defaultRun]);
export const isGhRun = (run: object): boolean => standsForGh.has(run);

/**
 * WHICH `run` READS THE CHECKOUT'S OWN REPOSITORY, with no repository aimed (a11ign/a11ign#5043, agent-org#1093). The narrowing and the due-index are keyed by the
 * repository a read is of, and a lane's `aimed` wrapper (`readLanes`) is a `run` that stands for `gh` and is aimed at another one, so `isGhRun` cannot say
 * it: the gate's `defaultRun`, and the first wave's wrappers made of an ambient `run`, are the ones that take `repositoryNow()`.
 */
const ambientRuns = new WeakSet<object>([defaultRun]);
export const isAmbientRun = (run: object): boolean => ambientRuns.has(run);

/** `defaultRun` with `gh`'s stderr CAPTURED on the error instead of inherited: for a read whose refusal is an answer the caller handles (#3724). */
const capturedRun = memoised(metered(ghWithin(GH_READ_TIMEOUT_MS, { stdio: "pipe" })));

/**
 * The reader a refusal-handling read asks through: the default one is swapped for the capturing one, and a test's `run` stands for `gh` as it is.
 * @param run the `gh` stand-in the reader calls, `defaultRun` or a test's own
 */
export const capturingStderr = (run: GhRunInRepository) => (run === defaultRun ? capturedRun : run);

export function ambientStandingFor<W extends object>(run: object, wrapper: W): W {
  if (ambientRuns.has(run)) ambientRuns.add(wrapper);
  return standingFor(run, wrapper);
}

export function standingFor<W extends object>(run: object, wrapper: W): W {
  if (standsForGh.has(run)) standsForGh.add(wrapper);
  return wrapper;
}
