import type { ClosureMemo } from "./command-classes-and-declarations/closure-scope-reading.types.ts";

/**
 * A hit found by the fallback full-text scan carries `noParser` and may be a sentence in a string rather than a read.
 */
export type ClosureHit = { requirement: "token" | "corpus" | "history", file: string, line: number, chain: string[], wrongDeclaration?: boolean, malformedDeclaration?: boolean,
  noParser?: string };

/** What one closure scan keeps while it walks: what it has found, which requirements its declarations have already exempted, and the names each file was scanned with. */
export type ClosureScan = { entry: string; memo: ClosureMemo; found: Map<string, ClosureHit>; exempt: Set<string>; seen: Map<string, Set<string>>; };

/** Where a closure scan's requirement patterns matched in one file: the scope of the code that can run, and the matches by pattern. */
export type ScopeReach = { scope: string; codeScope: string; matches: Map<number, RegExpExecArray | null>; };

/** A requirement match not yet placed by its line: the requirement, the file, its text, and the chain of files that reached it. */
export type UnplacedHit = { requirement: "token" | "corpus" | "history"; file: string; text: string; codeOnly: string; match: RegExpExecArray; chain: string[]; };

/** A requirement a job cannot meet, with the sentence that says so. */
export type UnmetClosureRequirement = { requirement: string; message: string; };

/** The fields of a refused token hit that decide whether the `// no-token:` remedy is offered for it. */
export type NoTokenRemedyHit = { requirement: string; chain: string[]; wrongDeclaration?: boolean; malformedDeclaration?: boolean; };

/** A `// no-token:` declaration line: its line number, and the name it declares, or null when it cannot be read as one. */
export type NoTokenHeader = { line: number; fn: string | null; };

/** A file the closure walk is about to scan, with the chain of files that reached it and the names it is reached by. */
export type ClosureVisit = { file: string; chain: string[]; names: Set<string>; };

/** A file whose requirement patterns are matched, with its text, its code only, its reach and the chain that reached it. */
export type PatternScanTarget = { file: string; text: string; codeOnly: string; reach: ScopeReach; chain: string[]; };

/** A corpus match's file text, with and without its comments. */
export type CorpusHitText = { text: string; codeOnly: string; };

/** Whether an entry's own `// no-token:` declarations are kept, and the refusal that stands in for them when one is wrong. */
export type EntryTokenDeclaration = { exemptToken: boolean; refused: ClosureHit | null; };

/** The options of one pattern match: where the pattern sits, the pattern, the requirement it answers, and the subject it reads. */
export type PatternMatchOptions = { index: number; pattern: RegExp; requirement: UnplacedHit["requirement"]; subject: "code" | undefined; };
