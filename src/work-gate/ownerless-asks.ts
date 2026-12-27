/**
 * The asks of open pull requests that no live session owns: which red or long-approved pull request is asked of `orchestrator`, and the order that carries each ask.
 * The flag that turns the asks on is read where the orders are decided, so this module makes an ask only when it is called.
 */

/** The flag `prs.ownerlessAsk`, default off. With it on, a red pull request the chairman opened with no session on it keeps its red build's order, addressed to `OWNERLESS_ASK_SESSION` instead of being withheld. */
export const OWNERLESS_ASK_FLAG = "prs.ownerlessAsk";
