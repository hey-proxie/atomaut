import type { StripClaimLabelsOptions } from "../close-rows-for-merged-pr/close-rows-for-merged-pr.types.ts";
import type { SettleOutcome } from "../close-rows-for-merged-pr/settle-closed-status.types.ts";

/** The function that strips a row's claim labels. */
export type StripClaimLabels = (rowNumber: number, labels: string[], options: StripClaimLabelsOptions) => void;

/** The function that settles a row's Status and returns the refusal for it, when it did not move. */
export type SettleRow = (rowNumber: number) => SettleOutcome;

/** The effects `settleAlreadyClosed` strips and settles with. */
export type StripAndSettleDependencies = { strip: StripClaimLabels; settle: SettleRow; };

/** One row to strip the claim labels of, and settle: its number, its labels, its repository, and the effects. */
export type StripAndSettleInput = { rowNumber: number; labels: string[]; repo: string; strip: StripClaimLabels; settle: SettleRow; };
