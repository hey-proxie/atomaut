/**
 * The board label and Project Status a filing gets.
 * `BACKLOG_LABEL` is imported from `project-vocabulary.ts`, not `claim-labels.ts`: `backlog` is not one of that file's four claim-lifecycle labels, and `READY_LABEL` stays there.
 */
import { READY_LABEL } from "../../claims/claim-labels.ts";
import { BACKLOG_LABEL } from "../../project/project-vocabulary.ts";
import { READY_FLAG } from "../issue-body-and-region-checks/filing-flags.ts";
import type { FilingBoarding } from "./board-choice.types.ts";
import { isSameLabel, labelValuesFromArgv } from "./label-arguments.ts";

/** The Project Status option a promoted row must end on, named the same as its label. */
export const READY_STATUS = "Ready";

/** An `epic` is never claimable (no Region, Acceptance or Open-check), so `--board=` boards it at Backlog and never `ready`. */
export const EPIC_LABEL = "epic";
export const BACKLOG_STATUS = "Backlog";

/** The two board labels, which `boardAndVerify` applies after the Status move and nothing else may. */
export const BOARD_LABELS = Object.freeze([BACKLOG_LABEL, READY_LABEL]);

/**
 * Which label, and which Project Status option of the same name, this filing gets: `backlog` unless `--ready` is given. A row filed with everything a claimant needs
 * can go straight to Ready; every other row starts in Backlog, since `ready` is a judgement a filer states on purpose, never a default. A `--label=ready` means `--ready`,
 * since read as anything else the row would carry both labels.
 * @param argv the arguments the filing was asked with
 * @returns the board label and its Project Status
 */
export function boardingFor(argv: string[]): FilingBoarding {
  const isReady = argv.includes(READY_FLAG)
    || labelValuesFromArgv(argv).some((label) => isSameLabel(label, READY_LABEL));
  return isReady ? { label: READY_LABEL, status: "Ready" } : { label: BACKLOG_LABEL, status: "Backlog" };
}
