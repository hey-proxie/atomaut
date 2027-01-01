import type { Title } from "./read-titles.types.ts";

/** The revisions and the checkout one check compares: the revision the pull request merges into, its head, and the folder of the checkout. */
export type CheckArguments = Readonly<{ base: string; head: string; checkout: string }>;

/** Runs git with `argv`, and `input` as its standard input when there is some, and returns its output. */
export type Git = (argv: readonly string[], input?: string) => Buffer;

/** One entry of a revision's tree: its mode, the object it names and its path. */
export type TreeEntry = Readonly<{ mode: string; sha: string; path: string }>;

/** What the check asks git. Each throws when git cannot answer. */
export type TitlesGit = Readonly<{
  /** The commit `base` and `head` both come from. */
  mergeBase: (base: string, head: string) => string;
  /** Every file of the revision `rev`. */
  filesOf: (rev: string) => readonly TreeEntry[];
  /** The text of each blob of `shas`, by sha. */
  textsOfBlobs: (shas: readonly string[]) => ReadonlyMap<string, string>;
}>;

/** The source files of one revision: each file's blob, by path. */
export type Tree = ReadonlyMap<string, string>;

/** The titles of the files that differ, on each side, and the text of those at the head, by path. */
export type Sides = Readonly<{ base: readonly Title[]; head: readonly Title[]; written: ReadonlyMap<string, string> }>;

/** What the CLI reads and where a line goes. */
export type CliDependencies = Readonly<{ argv: readonly string[]; body: string; read: (arguments_: CheckArguments) => Sides; say: (line: string) => void }>;

/** The text of one blob in a `--batch` answer, and where the record after it starts. */
export type BlobRecord = { text: string; next: number };
