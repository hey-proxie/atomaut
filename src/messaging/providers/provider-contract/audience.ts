/** Who a message is for, and so how many destinations a provider may route to. */

/**
 * Who a message is for. `ask` needs the chairman; `announcement` is told to him and asks nothing. The only two there are.
 * A provider refuses `actions` on an announcement always, because nothing there may require a reply. An absent `audience` means `ask`, where every send went before the field existed, and it is the core that refuses a kind with no declared audience.
 */
export const AUDIENCE = Object.freeze({ ask: "ask", announcement: "announcement" });

/** Typed as strings on purpose: it is what an UNTRUSTED `audience` is checked against, so `includes` must accept one. */
export const AUDIENCES: readonly string[] = Object.freeze(Object.values(AUDIENCE));

/** How many distinct destinations a provider may route the audiences to: one per audience at most. */
export const MAX_DESTINATIONS = AUDIENCES.length;
