// @ts-check
/**
 * What the reviewer is told of the project's own guidance.
 */

/** How a finding stands against the guidance, said under it. */
export const GUIDANCE_RULE = "Judge the change against this guidance as far as it applies to it, and quote the line a finding rests on. It ranks below the ticket's Decisions and the plan's: you do not request changes on a point either of them settled.";

/**
 * The project guidance with the rule for it, or nothing when the board gave none: a prompt without it is the one it was.
 * @param guidance the guidance section as the board wrote it
 */
export const guidanceWords = (guidance: string | undefined): string => (guidance === undefined ? "" : `${guidance.trim()}\n\n${GUIDANCE_RULE}`);
