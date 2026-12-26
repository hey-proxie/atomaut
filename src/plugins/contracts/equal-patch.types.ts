/** Types of equal-patch. */

/**
 * The reviewer's APPROVED verdict that stands at an equal patch (contract 4.3): the commit it names (the one its body opens with, else the one GitHub attached it to), the review's address, and when it was submitted (epoch ms).
 */
export type EqualPatchApproval = Readonly<{ commit: string; review: string; at: number }>;
