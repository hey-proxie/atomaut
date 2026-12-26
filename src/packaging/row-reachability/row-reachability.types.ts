/** A lookup that could not be asked: it reports `null` in place of its answer, so the verdict is "cannot say". */
export type UnaskedLookup = { subjectsMissing: null } | { heldRegions: null };
