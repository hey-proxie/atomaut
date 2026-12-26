/**
 * The types of the command's parsing: the split of its arguments, the declaration base it builds, and the parse outcomes.
 */
import type { DeclaredState, Declaration, DoneWhenReading, Refusal } from "./index.types.ts";

/** The arguments split into their words, their flags and the flags that were not known. */
export type SplitArguments = { words: string[]; flags: Record<string, string>; unknown: string[]; };

/** The arguments of taking one flag: the argument list, the position of the flag, its match, and what is taken so far. */
export type TakeFlagArguments = { argv: string[]; index: number; named: RegExpExecArray; out: SplitArguments; };

/** The options a declaration is parsed with: the session, the clock and the flag values. */
export type ParseOptions = { session: string | null; now: number; to?: string; on?: string; met?: string; };

/** The same options once the flags are read: a flag that was not given is `null`. */
export type ParseOptionsWithFlags = { session: string | null; now: number; to: string | null; on: string | null; met: string | null; };

/** The part every declaration shares: the session, the state and the time it was stamped. */
export type DeclarationBase = { session: string; state: DeclaredState; at: number; };

/** The parts of a declaration that come from its words: the base, and the words after the state. */
export type DeclarationWords = { base: DeclarationBase; rest: string[]; };

/** The arguments of parsing a `done`: the base, the words after the state, and the reading given by `--met`. */
export type DoneArguments = DeclarationWords & { met: string | null; };

/** The arguments of parsing a `blocked`: the base, the words after the state, and the flags that shape the wait. */
export type BlockedArguments = DeclarationWords & { to: string | null; on: string | null; session: string; };

/** The arguments of parsing a `blocked --on`: the base, the row's match, the reason, the row it waits on and the owed session. */
export type BlockedOnArguments = { base: DeclarationBase; row: RegExpExecArray; reason: string; on: string; to: string | null; };

/** The outcome of parsing: the declaration it makes, or the refusal that names why there is none. */
export type ParseOutcome = { declaration: Declaration } | { refused: Refusal; };

/** The outcome of reading `--met`: the readings, or the refusal that names why there are none. */
export type MetOutcome = { met: DoneWhenReading[] } | { refused: Refusal };
