/** The registry and tag readers the wait checks are given: the dist-tags of a package and whether a tag exists. */
export type Readers = { distTags: (package_: string) => Record<string, string> | null; tagExists: (tag: string) => boolean | null };

/** An order the product manager is given, with the subject it is about. */
export type ProductManagerOrder = { session: string; subject: string; prompt: string };

/** Only the subject of an order, which is all the subject list needs. */
export type SubjectOf = { subject: string };
