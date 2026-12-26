
/** A hand fix a pull request declares: what it did, and the gate it went through. */
export type HandFix = { did: string; gate: string; };

/** A line that declares a change is not a hand fix: its kind and the reason it is not one. */
export type NotHandFix = { kind: string; reason: string; };

/** What the declaration lines of a pull request are read into: its hand fixes, the lines that are not hand fixes, and the malformed lines. */
export type DeclarationReading = { handFixes: HandFix[]; notHandFixes: NotHandFix[]; malformed: string[]; };

/** One declaration line, with the lists it is read into. */
export type DeclarationLine = { line: string; handFixes: HandFix[]; notHandFixes: NotHandFix[]; malformed: string[]; };
