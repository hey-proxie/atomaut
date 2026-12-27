/** A `node` binary and the units that name it, by unit name. */
export type NodeBinary = { binary: string, callers: string[] };

/** A rendered unit: its file name and its text. */
export type Unit = { name: string, text: string };
