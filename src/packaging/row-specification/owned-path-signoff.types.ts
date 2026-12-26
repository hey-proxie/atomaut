/** A sign-off input whose one lookup failed, so the check must answer CANNOT_ASK and never a pass. */
export type BrokenSignoffLookup = { changed: null } | { body: null } | { facts: null };
