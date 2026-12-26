// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every row read and write here is the fake code host's rows (A11-160, steps 6 and 9); `git`, `herdr` and `row-claim` are injected seams, and nothing imported reaches the real one
/**
 * The shared fixtures of the closed-row tests: the agent list herdr gives, and the `gh` stand-in that no test may reach.
 */
import type { Agent } from "../../claims/idle-claimant.types.ts";

/** What the code under test is handed in place of `gh`: the fake code host acts on its own state, so a call that reached it would be a read or a write that went around the code host. */
export const noGh = (): string => { throw new Error("the fake code host acts on its own state: no gh is run"); };

/**
 * The org as herdr lists it: both standing panes (a COMPLETE listing) and whatever else is passed.
 * @param others the other labels herdr lists, beside the two standing panes
 */
export const org = (...others: string[]): Agent[] => ["ceo", "orchestrator", ...others].map((label) => ({ label, status: "idle" }));
