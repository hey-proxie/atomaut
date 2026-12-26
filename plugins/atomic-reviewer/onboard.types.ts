/** A `trust_level` entry of Codex's config, as a test reads it. */
export type TrustLevelEntry = { trust_level: string };

/** Writes the text of a Codex config for the clones a test names, by name. */
export type ClonesConfigText = (clones: Record<string, string>) => string;
