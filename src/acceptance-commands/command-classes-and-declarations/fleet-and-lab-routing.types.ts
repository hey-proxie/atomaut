/** One resource a row's Acceptance may name or invoke: its pattern, the reason it routes a row, and whether it names a thing rather than invoking it. */
export type ResourceDeclaration = { pattern: RegExp; reason: string; named: boolean; };

/** The resource patterns as the routing reads them: each with its reason, and the patterns that only name a thing. */
export type ResourcePatterns = { patterns: [RegExp, string][]; namedNotInvoked: Set<RegExp>; };

/** A fleet or lab mention the row's trimming hid, with the form that hid it. */
export type UntrimmedFleetMention = { reason: string; form: "bullet" | "scope disclaimer"; };

/** Where a row's own fleet answer and its Acceptance disagree, which one won, and why. */
export type DeclarationDisagreement = { declared: "no" | "yes"; routed: boolean; reason: string | null; };

/** A disagreement under a declared No: the row is routed, or a named mention was silenced. */
export type NoDeclarationDisagreement = { declared: "no"; routed: boolean; reason: string | null; };

/** One lazily continued block being trimmed: whether it is open, and whether a blank line came just before it. */
export type LazyBlock = { open: boolean; afterBlank: boolean; };

/** The trim's state while it walks a section: whether it is inside a fence, and the block it is in. */
export type LazyBlockState = { inFence: boolean; block: LazyBlock; };

/** One line's step through a trim: whether the line is kept, and the state after it. */
export type LazyBlockStep = { keep: boolean; state: LazyBlockState; };
