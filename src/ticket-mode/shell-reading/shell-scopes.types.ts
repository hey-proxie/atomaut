import type { ShellScript } from "./shell-script.types.ts";

/** A stretch of a script from the step at `first` to the one at `last`; `name` is the function's whose body it is. */
export type Span = Readonly<{ first: number; last: number; name?: string }>;

/** A step of a script, the one after it and its place. */
export type Standing = Readonly<{ step: ShellScript[number]; next: ShellScript[number] | undefined; at: number }>;

/** The compound commands still open, by the place of each one's first step, and those paired with their last. */
export type Pairing = Readonly<{ open: number[]; groups: Map<number, number> }>;

/** The spans of a `script`, and the step `at` which some may end. */
export type Leaving = Readonly<{ spans: readonly Span[]; at: number; script: ShellScript }>;
