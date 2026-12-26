/** A verdict the answerer may try: Reading 2's own words, and the spans quoted before Reading 1, among which is the plan decision. Else why it waits for a person. */
export type VerdictRead = Readonly<{ reading2: string; quoted: readonly string[] }> | Readonly<{ parked: string }>;
