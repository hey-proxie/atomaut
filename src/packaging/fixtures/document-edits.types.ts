/** A key of a declared entry: the name the entry is known by in the document. */
export type KeyedEntry = { key: string };

/** A deep copy of a document, with the node the path's parent keys reach and the last key of the path. */
export type CopiedParent = { copy: any; parent: any; last: string };
