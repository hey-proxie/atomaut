// @ts-check
/** What a verifier run said when the data did not cover enough yet (HEY-220): the check `id`, when to read it again and what it saw. */
export type ReadAgain = Readonly<{ id: string; readAgainAt: number; evidence: string }>;

