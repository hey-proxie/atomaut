/** The inputs of placing the pages: the staging directory, the directory they are published into, and the pages. */
export type PlacePagesInput = { staging: string; out: string; pages: { file: string; held: boolean }[] };

/** A file to write into the staging directory, then to move into the directory it is published into. */
export type TextWrite = { staging: string; out: string; file: string; text: string };
