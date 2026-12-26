/** One order the gate decided for a red pull request, as these tests read it: who is woken, why, and what it says. */
export type GateOrder = { session: string, cause: string, prompt: string };
