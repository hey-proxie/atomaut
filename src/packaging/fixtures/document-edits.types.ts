/** A key of a declared entry: the name the entry is known by in the document. */
export type KeyedEntry = { key: string };

/** An object or a list of a JSON document, read and written by key. */
export type JsonNode = Record<string, unknown>;

/** A deep copy of a document, with the node the path's parent keys reach and the last key of the path. */
export type CopiedParent<T> = { copy: T; parent: JsonNode; last: string };
