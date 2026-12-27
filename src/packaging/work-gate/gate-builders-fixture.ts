/** Builders shared by the gate's test files: the fake code host's seed, pull-request and row shapes, and the fixed clocks. */
import { beforeEach, afterEach } from "node:test";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";

/**
 * A11-160 (step 6): the readers this file tests that moved into the GitHub plugin's rows (the required checks, `main`'s tip, the closed answer rows, the recently closed rows, a row's timeline, a pull request's commits and
 * patch, the ready flip) read the FAKE code host's world, which a test seeds; nothing here hands them GitHub's answers. What each operation sends and how it reads GitHub's answer is the plugin's, and tested there
 * (`plugins/github/rows/gate-reads.test.ts`, `gate-pull-reads.test.ts`, `required-contexts.test.ts`).
 */
export const seedHost = () => {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  return host;
};

export const seedWorld = () => seedHost().rowsWorld;

/** A `run` for a reader that takes one: the fake code host acts on its own state, so a call to it means a reader reached for GitHub. */
export const noGh = (): string => {
  throw new Error("the fake code host acts on its own state: no gh is run");
};

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());
