/** A stored event that carries a note of its own, read by the store's tests. */
export type NoteRecord = { note: string };

/** What is told each text a watched `JSON.parse` is given. */
export type ParseSeen = (text: string) => void;

/** A run of code whose `JSON.parse` calls are watched. */
export type RunWatched = () => void;

/** Puts back the `JSON.parse` that a watch replaced. */
export type RestoreParse = () => void;
