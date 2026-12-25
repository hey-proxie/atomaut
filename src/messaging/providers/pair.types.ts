/** A function that writes one line of text. */
export type LineWriter = (line: string) => void;

/** The ports and places the pairing command is run with, each optional. */
export type PairMainOptions = {
  fetch?: typeof fetch; home?: string; cwd?: string; env?: Record<string, string | undefined>; out?: LineWriter; err?: LineWriter; importModule?: (url: string) => Promise<unknown>;
};

/** The places a host file is looked for: the current directory, the environment and the home directory. */
export type SitePlaces = { cwd: string; env: Record<string, string | undefined>; home: string | undefined; };

/** The flags the pairing command was given: its help request and project root, or the refusal of a flag it does not have. */
export type FlagReading = { help: boolean; root: string | undefined; } | { refusal: string; };
