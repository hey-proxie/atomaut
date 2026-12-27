/** What a finding says about its row: the question, the field it disagrees in, what disagrees, and the session that must act. */
/** A row a pull request body closes: `repo` is the repository it names, `null` for an unqualified `#n`. */
export type ClosedRef = { repo: string | null; number: number; };
