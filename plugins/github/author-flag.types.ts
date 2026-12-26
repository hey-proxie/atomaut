/** The state of the machinery canary, as far as the author switch reads it: its flags, each with its `on` mark. */
export type CanaryState = { flags?: Record<string, { on?: unknown } | undefined> };

/** Reads the text of the file at a path. */
export type ReadFile = (path: string) => string;

/** Writes a line of text. */
export type WriteText = (text: string) => void;

/** The readers and writers `main` uses, each defaulting to the process's own, and the arguments it is run with. */
export type AuthorFlagOptions = {
  argv?: readonly string[];
  read?: ReadFile;
  out?: WriteText;
  writeError?: WriteText;
};
