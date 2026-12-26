import type { standoffRun } from "./pool-standoff-fixture.ts";

/** A stand-off run, as the fixture builds it. */
export type Standing = Awaited<ReturnType<typeof standoffRun>>;

/** The fake host methods a second-pull test hands a round after. */
export type HostMethod = "readReplies" | "readReviewState" | "rerunFailedChecks";

/** Tells whether the call it watches has happened yet. */
export type HasHappened = () => boolean;

/** Runs a step once, with no value. */
export type Step = () => void;

/** A host method as the fake host holds it: any arguments, answering a promise of anything. */
export type HostCall = (...arguments_: unknown[]) => Promise<unknown>;
