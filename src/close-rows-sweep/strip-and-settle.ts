/**
 * The claim strip and Status settle of a row the sweep closed or found closed.
 * Imports are relative: the close job runs with no install or build.
 */

import type { Refusal } from "../close-rows-for-merged-pr/settle-closed-status.types.ts";
import type { LabelledRow } from "../index.types.ts";
import type { StripAndSettleDependencies, StripAndSettleInput } from "./strip-and-settle.types.ts";

/**
 * Strips the claim of, and settles, a row GitHub closed natively before either path ran, and returns the refusal for each row whose Status did not move.
 * GitHub can close a row natively, so its claim is as stale as one this script closes; the settle answer is read, so a Status that did not move is never reported done.
 * It is split out of closeOnePr for its complexity budget.
 * @param already the rows GitHub closed natively, with their labels
 * @param repository the repository as owner/name
 * @param deps the strip and settle effects
 * @param deps.strip removes the claim labels of a row
 * @param deps.settle settles a row's Status
 */
export function settleAlreadyClosed(already: LabelledRow[], repository: string, { strip, settle }: StripAndSettleDependencies): Refusal[] {
  const unsettled: Refusal[] = [];
  for (const { number: rowNumber, labels } of already) unsettled.push(...settleAlreadyClosedRow({ rowNumber, labels, repo: repository, strip, settle }));
  return unsettled;
}

function settleAlreadyClosedRow({ rowNumber, labels, repo: repository, strip, settle }: StripAndSettleInput): Refusal[] {
  console.log(`SWEEP: #${rowNumber} ALREADY CLOSED -- left alone.`);
  return stripAndSettle({ rowNumber, labels, repo: repository, strip, settle });
}

export function stripAndSettle({ rowNumber, labels, repo: repository, strip, settle }: StripAndSettleInput): Refusal[] {
  strip(rowNumber, labels, { repo: repository, logPrefix: "SWEEP" });
  return settle(rowNumber).refused;
}
