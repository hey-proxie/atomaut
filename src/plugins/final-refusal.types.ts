/** An error that says a restart of the process cannot mend it: only a change to the host file or the machine can (HEY-180). A plugin imports core's types only (ADR 0001), so the marker is structural, not a class. */
export type FinalRefusal = Error & Readonly<{ final: true }>;

/** The marker a refusal carries when it says a restart cannot mend it, which a plugin may read off any error. */
export type FinalMarker = { final?: unknown };
