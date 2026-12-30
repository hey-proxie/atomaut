/** How a hold on purpose ended: what goes on holding the pull request, or why it did not end. */
export type EndedHold = Readonly<{ stillHeld: string | null }> | Readonly<{ failure: string }>;
