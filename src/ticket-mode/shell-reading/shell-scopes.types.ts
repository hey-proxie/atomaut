import type { ShellScript } from "./shell-script.types.ts";

/** A stretch of a script from the step at `first` to the one at `last`; `name` is the function's whose body it is. */
export type Span = Readonly<{ first: number; last: number; name?: string }>;

/** The place of each compound command's last step under that of its first. */
export type Groups = ReadonlyMap<number, number>;

/** The compound commands of a script, each way round. */
export type Compounds = Readonly<{ groups: Groups; openers: Groups }>;

/** The shells of a script under the places of their first and last steps, the places where its directory turns uncertain, and those of each `)` that ends a `case` pattern. */
export type Scopes = Readonly<{ opening: ReadonlyMap<number, readonly Span[]>; closing: ReadonlyMap<number, readonly Span[]>; uncertain: ReadonlySet<number>; patternEnds: ReadonlySet<number> }>;

/** A step of a script, the one after it and its place. */
export type Standing = Readonly<{ step: ShellScript[number]; next: ShellScript[number] | undefined; at: number }>;

/** The compound commands still open, by the place of each one's first step, and those paired with their last. */
export type Pairing = Readonly<{ open: number[]; groups: Map<number, number> }>;

