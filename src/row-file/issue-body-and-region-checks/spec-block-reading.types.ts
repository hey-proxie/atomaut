import type { SpecValue } from "./index.types.ts";

/** The problems a spec block has, or the reason it does not read as YAML at all. */
export type SpecProblems = { problems: string[] } | { unreadable: string };

/** The `spec` fences of a row body: the text of each, in order, and whether one is never closed. */
export type SpecFences = { blocks: string[]; unterminated: boolean; };

/** One fenced block of a row body: the lines its opening and closing fences sit on, and the fence's info string. */
export type SpecFence = { start: number; end: number; info: string };

/** One entry of a `tests.cases` list, with its position in the list. */
export type SpecCaseAt = { one: SpecValue; caseIndex: number; };

/** One sentence of a case (`given`, `when` or `then`), with the path it is reported under. */
export type CaseSentence = { at: string; name: "given" | "when" | "then"; value: SpecValue | undefined; };
