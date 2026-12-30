/** The fields of an ask's key: the key, its kind and the reason it names no row. */
export type AskFieldsOptions = { key: string; kind: string; rowLess: string | null; };

/** The key of an ask and the reason it names no row, if any. */
export type AskKeyOptions = { key: string; rowLess: string | null; };
