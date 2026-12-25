/** A wait on a row, a pull request or a labelled reference: it clears when that row is closed, merged or labelled. */
export type ReadableWait = { state: "closed" | "merged" | "labelled" | "unlabelled", label: string | null, repo: string | null, number: number, key: string, text: string };

/** A wait that names no condition the tool can read: `manual`. */
export type ManualWait = { state: "manual", text: string };

/** A `Waiting-for:` value outside the grammar: it is kept, and said, never dropped. */
export type UnreadableWait = { state: "unreadable", text: string };

/** A wait on a package's dist-tags: published at a floor, or `latest` caught up to `next`. */
export type NpmWait = { state: "published" | "latest-next", pkg: string, distTag: string, floor?: string, key: string, text: string };

/** A wait on a tag of this repository's remote. */
export type TagWait = { state: "tagged", tag: string, key: string, text: string };

/**
 * Any wait a `Waiting-for:` line declares.
 * `key` is how a reference is looked up in the facts: `#n` for this repository, `owner/repo#n` otherwise; `npm:<pkg>` for a package's dist-tags and `tag:<tag>` for a tag of this repository's remote.
 * A wait that names its condition clears the moment that condition is true, which a wait that names only a row cannot do.
 */
export type Wait = ReadableWait | NpmWait | TagWait | ManualWait | UnreadableWait;

/** A reference a wait names: its repository when it names one, its number, and the key it is looked up by. */
export type WaitReference = { repo: string | null; number: number; key: string; };
