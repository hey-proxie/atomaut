import type { followed } from "../pool/fixtures/plan-and-ci-fixture/followed-tracker.test.support.ts";
import type { setup } from "../pool/fixtures/run-setup-fixture.test.support.ts";

/** The pool of a test board. */
export type Made = ReturnType<typeof setup>;

/** A test board: the tracker and the pool over it. */
export type Board = Readonly<{ world: ReturnType<typeof followed>; made: Made }>;
