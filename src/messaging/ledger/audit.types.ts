/** A ledger line, read as a record: its fields depend on its kind. */
/** A misuse found in one ledger line: the half that failed, the message it is about, and a cut excerpt of its text. */
export type Misuse = { half: string; messageRef: string; excerpt: string };

/** A misuse with its time: what `eventOf` turns into a failure entry. */
export type MisuseEntry = { misuse: Misuse; at: number | undefined };
