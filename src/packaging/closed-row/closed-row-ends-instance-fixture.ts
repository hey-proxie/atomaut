/**
 * The shared fixtures of the closed-row tests: the agent list herdr gives, and the `gh` stand-in that no test may reach.
 */

/** What the code under test is handed in place of `gh`: the fake code host acts on its own state, so a call that reached it would be a read or a write that went around the code host. */
export const noGh = (): string => { throw new Error("the fake code host acts on its own state: no gh is run"); };
