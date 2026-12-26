/** A row the fake tracker holds: its number, the file its Region names, and its labels. */
export type HeldRow = { number: number; file: string; labels?: string[] };

/** The one call a list reader makes on the connection: the name it is answered by, the call it must match, and the file it is made in. */
export type AskedRead = { by: string; call: RegExp; in: string };

/** A gate read with the one call it makes, so a test can drive every read through one code host. */
export type GateRead = { name: string; read: () => unknown };

/** One call of a batch of commands: the arguments it was given. */
export type BatchCall = { args: string[] };

/** Records a merged pull request of the fake code host, given its number and its merge and update times. */
export type MergedRecorder = (number: number, mergedAt: string, updatedAt: string) => unknown;

/** A row or pull request known by its number alone. */
export type NumberedItem = { number: number };
