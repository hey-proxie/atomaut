/** A value read from a row's `spec` block: a string, a list, or a map of fields. */
export type SpecValue = string | SpecValue[] | SpecMap;

/** A map of `spec` fields, by field name. */
export type SpecMap = { [key: string]: SpecValue };
