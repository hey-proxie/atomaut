/** A price row of a provider other than Claude's: the prefix its model names start with. */
export type PrefixedPriceRow = { prefix: string; };

/** A price row named by its model. */
export type ModeledPriceRow = { model: string; };
