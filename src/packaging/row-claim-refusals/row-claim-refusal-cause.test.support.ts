/** The fixtures the tests of `row-claim-refusal-cause.test.ts` share with the tests moved out of it. */

import assert from "node:assert/strict";

import type { ThrowingCall } from "../../lib/processes/thrown-by.types.ts";
import { substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fetchLabels } from "../../row-claim/claim-writes/claim-release-and-decline/row-read.ts";
import type { GhStandIn } from "./row-claim-refusal-cause.types.ts";

export const REPO = "a11ign/agent-org";

export const RATE = "GraphQL: API rate limit already exceeded";

export const NOT_THROWN = Symbol("not thrown");

/**
 * A `run` that fails as `defaultRun` does when `gh` fails: it throws what `execFileSync` throws, carrying the child's stderr. `row-claim-refusal-cause.e2e.test.ts` holds a real child's error to the same shape.
 * @param stderr the text `gh` wrote to its stderr before it failed
 */
export const ghThatRefuses = (stderr: string) => (): string => {
  const written = stderr && `${stderr}\n`;
  throw Object.assign(new Error(`Command failed: gh api\n${written}`), { status: 1, stderr: written });
};

/**
 * The message a refused read throws, which is the refusal the claim prints: the code host's read fails with what the child threw, and the claim words the refusal.
 * @param run the stand-in `gh`, which throws when it fails
 */
export function refusalOf(run: GhStandIn): string {
  substituteCodeHost(hostRefusingReads(run));
  const error = errorOrNotThrown(() => fetchLabels(1246, { repo: REPO }));
  if (error === NOT_THROWN) assert.fail("a refused read must throw, not guess");
  return (error as Error).message;
}

export function hostRefusingReads(run: GhStandIn) {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  host.rowsWorld.failures.set("readRestRow", thrownBy(run) as Error);
  return host;
}

/**
 * The error `gh` would have thrown: the failed child's, with its stderr.
 * @param run the call to make, which is expected to throw
 */
export function thrownBy(run: GhStandIn): unknown {
  const error = errorOrNotThrown(run);
  if (error === NOT_THROWN) assert.fail("the stand-in for gh must fail");
  return error;
}

/**
 * The error `run` throws, or `NOT_THROWN` when it returns.
 * @param run the call to make
 */
export function errorOrNotThrown(run: ThrowingCall): unknown {
  try {
    run();
    return NOT_THROWN;
  } catch (error) {
    return error;
  }
}
