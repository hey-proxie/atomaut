/** One item of a Region, as written, and whether it stands at or after a negative lead-in on its line. */
export type RegionItem = Readonly<{ words: string; negated: boolean }>;
