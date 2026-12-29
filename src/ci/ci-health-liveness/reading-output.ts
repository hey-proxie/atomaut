/** What a reading is turned into: the exit code, the printed line and the gate's offer. */
import { READY_LABEL } from "../../claims/claim-labels.ts";
import type { HealthOrder, Reading } from "../ci-health-liveness.types.ts";
import { VERDICT } from "./verdict.ts";

/** Only PRESENT is a pass. NOT YET is not a finding, and CANNOT TELL is not a pass either. */
export const EXIT = Object.freeze({ PRESENT: 0, NOT_YET: 3, SILENT: 1, NO_COMMENT: 1, CANNOT_TELL: 2 });

/**
 * THE EXIT OF SEVERAL READINGS: the most alarming one decides, so a healthy tracker never excuses another. A finding (SILENT, NO COMMENT) is KNOWN to be wrong and outranks
 * CANNOT TELL, which may be nothing; CANNOT TELL outranks NOT YET, which is only early; only all PRESENT is a pass.
 * @param readings the readings to combine into one exit code
 */
export function exitFor(readings: Reading[]): number {
  const code = { [VERDICT.PRESENT]: EXIT.PRESENT, [VERDICT.NOT_YET]: EXIT.NOT_YET, [VERDICT.SILENT]: EXIT.SILENT,
    [VERDICT.NO_COMMENT]: EXIT.NO_COMMENT, [VERDICT.CANNOT_TELL]: EXIT.CANNOT_TELL };
  const rank: number[] = [EXIT.PRESENT, EXIT.NOT_YET, EXIT.CANNOT_TELL, EXIT.SILENT];
  let worst: number = EXIT.PRESENT;
  for (const reading of readings) {
    const next = code[(reading.verdict as keyof typeof code)];
    if (rank.indexOf(next) > rank.indexOf(worst)) worst = next;
  }
  return worst;
}

/**
 * THE GATE'S OFFER to `product-manager`, in `rowOffBoardOrders`'s shape, and that shape is the gate's own: `work-gate.ts`'s `decide` pushes it in one line.
 * `repo` is the tracker's repository when several are read: it joins the key, so a miss in
 * each tracker is its own question, and it is named in the prompt. Only SILENT and NO COMMENT are offered: PRESENT and NOT YET
 * are nothing to do, and CANNOT TELL is not a finding about the week (the tick prints it on stderr), so no order is raised for it.
 *
 * KEYED ON THE SLOT AND THE VERDICT, so a settled question is the same string and the wake ledger does not re-ask it, while a
 * SILENT week that becomes NO COMMENT (or a new week) is a new question.
 * @param reading the reading the offer is made from
 * @param repository the tracker's repository, or `""` when only one is read
 */
export function ciHealthOrders(reading: Reading, repository: string = ""): HealthOrder[] {
  if (reading.verdict !== VERDICT.SILENT && reading.verdict !== VERDICT.NO_COMMENT) return [];
  const discriminator = `${repository === "" ? "" : `${repository}/`}${reading.slotAt}/${reading.verdict.replace(" ", "-").toLowerCase()}`;
  return [{
    session: "product-manager",
    cause: "ci-health-missing",
    subject: "ci-health",
    discriminator,
    prompt: ciHealthOrderPrompt(reading, repository),
    causeKey: `product-manager/ci-health-missing/${discriminator}`,
  }];
}

function ciHealthOrderPrompt(reading: Reading, repository: string): string {
  const half = reading.verdict === VERDICT.SILENT ? "the `schedule` run" : "the comment on the report issue";
  return `The week's CI-health report did not arrive: ${half} is missing (${reading.verdict}).\n${readingLine(reading, repository)}\n`
    + `A finding is a row: file it \`${READY_LABEL}\` with the cause named (a schedule GitHub disabled after 60 days without activity, a run that failed, `
    + "a comment the script refused) and its owner. THIS ORDER DOES NOT FIX THE SCHEDULE, and it is not raised again for the same slot and verdict.";
}

/**
 * One line a person or a tick log can read. `repo` names the tracker's repository when more than one is read, so two lines are told apart; with one it is left out.
 * @param reading the reading the line states
 * @param repository the tracker's repository, or `""` when only one is read
 */
export function readingLine(reading: Reading, repository: string = "") {
  return `ci-health liveness${repository === "" ? "" : ` (${repository})`}: ${reading.verdict}${reading.slotAt ? ` -- slot ${reading.slotAt}` : ""}: ${reading.detail}`;
}
