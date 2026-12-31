import type { ReadFile } from "./declaration-units.types.ts";

/** Which top-level declarations of one file differ between its old text and its new one. */
export interface ChangedDeclarations {
  /** Declarations and imported names whose code or source changed, was added or was removed, and those that lost an export. */
  names: Set<string>;
  /** A statement with no name differs. */
  load: boolean;
  /** Names the removed or changed declarations were exported under before. */
  formerExports: Map<string, string[]>;
}

/** One file's text read into units: the units themselves, the tokens of each named declaration, the links of each import and re-export, and the tokens of the statements that have no name. */
export interface Compiled {
  units: ReadFile;
  code: Map<string, string>;
  links: Map<string, string>;
  load: string;
}
