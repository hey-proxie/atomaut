import type { People } from "../../plugins/contracts/tracker-records.types.ts";

/** A timer of the driven clock: what it runs, its period, and the clock time it is next due. */
export type DrivenTimer = { run: () => void; ms: number; due: number };

/** Answers one call that a test left out, by ending it. */
export type CallAnswer = () => void;

/** A Linear call's work, which a test answers with `T` when it ends. */
export type LinearWork<T> = () => Promise<T>;

/** Answers the people read that a test left out, with the people it names. */
export type PeopleAnswer = (people: People) => void;
