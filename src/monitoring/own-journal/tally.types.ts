import type { Shaped } from "./rules.types.ts";

/** A type with the keys of `T`, none of them read-only. */
export type Counted<T> = { -readonly [K in keyof T]: T[K] };

/** A journal line the tally counts: its host, its message and its time in milliseconds, with what the rules make of it. */
export type TallyLine = Readonly<{ host: string; message: string; atMs: number }> & Shaped;

/** The time now, in milliseconds. */
export type Clock = () => number;

/** Whether a held failure is due: it has waited out its time, as of the clock's now. */
export type DuePredicate = (line: TallyLine) => boolean;

/** The cgroup the kernel last named on a host: when, and whether its kill is not to be counted, having been meant or counted already. */
export type NamedCgroup = Readonly<{ atMs: number; isDone: boolean }>;
