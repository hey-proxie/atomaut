/** A link on the index page: the file and its label. */
export type PageLink = { file: string; label: string };

/** The inputs of the index page: when it was generated, why, the heads read, the pages and the failures. */
export type IndexPageInput = { generatedAt: number; reason: string; heads: Record<string, string>; pages: { file: string; label: string }[]; failed: string[] };
