/**
 * Files one row: the tracker and the refusals before anything is read, the create call, then the board, label and Roadmap read-back that confirm the row landed.
 * The tracker choice, the refusals and plan, the filing of the plan and the seams are each in `filing-a-row/`.
 */
import { sessionFromArgv } from "../issue-body-and-region-checks/filing-arguments.ts";
import type { CreateIssueSeams } from "./filing-a-row.types.ts";
import { fileIssue } from "./filing-a-row/file-planned-row.ts";
import { checkFilingArguments, planIssue } from "./filing-a-row/filing-plan.ts";
import { mergeIssueDependencies } from "./filing-a-row/filing-seams.ts";
import { trackerForFiling } from "./filing-a-row/filing-tracker.ts";
import { printRefusal } from "./refusal-printing.ts";

/**
 * Checks, then (only if it passes) files, with `Filed-by:` and a board label appended into the body/argv
 * that actually reach `gh`, adds the new issue to Project 2 with a matching Status, and REFUSES to
 * report success until a fresh read-back confirms all three landed -- #844: `row-file` used to hand a
 * created issue straight to `gh` with nothing else, so the filer had to remember the board and the
 * labels by hand, and five rows filed one night landed off Project 2, one (#844's own measurement) with
 * no labels at all. A row this cannot board is refused, not reported filed halfway: it prints exactly
 * which of the three did not stick and a distinct exit code, never a plain success for a row nothing
 * else can find.
 *
 * The tracker is chosen before anything reads a repository, because the blocker, the milestones, the labels and the board all live in it. A `--ready` row's directories are checked, and a backlog row's are not, since a backlog judgement can wait for pickup.
 *
 * Injectable `spawnGh`/`run`/`fetchBoardStatus`/`loadLanesConfig` so a test can prove every step -- the
 * label composed into argv, the lane derivation, the board-add call, the Status move, and the read-back
 * -- without spawning a real `gh`, reaching GitHub, or reading a real `docs/lane-ownership.json`.
 * @param argv the list of string
 * @param dependencies
 *   `declaration` (#4078) is the project's `tracker`, `code` and `dora` lists, which `rowTracker` reads; the home project's by default
 * @param dependencies.spawnGh Injectable `spawnGh`/`run`/`fetchBoardStatus`/`loadLanesConfig` so a test can prove every step -- the label composed into argv, the lane derivation, the board-add call, the Status move, and the read-back -- without spawning a real `gh`, reaching GitHub, or reading a real `docs/lane-ownership.json`.
 * @param dependencies.run Injectable `spawnGh`/`run`/`fetchBoardStatus`/`loadLanesConfig` so a test can prove every step -- the label composed into argv, the lane derivation, the board-add call, the Status move, and the read-back -- without spawning a real `gh`, reaching GitHub, or reading a real `docs/lane-ownership.json`.
 * @param dependencies.fetchBoardStatus Injectable `spawnGh`/`run`/`fetchBoardStatus`/`loadLanesConfig` so a test can prove every step -- the label composed into argv, the lane derivation, the board-add call, the Status move, and the read-back -- without spawning a real `gh`, reaching GitHub, or reading a real `docs/lane-ownership.json`.
 * @param dependencies.fetchLabels the fetchLabels
 * @param dependencies.moveStatus the moveStatus
 * @param dependencies.ensureLabels the ensureLabels
 * @param dependencies.loadLanesConfig Injectable `spawnGh`/`run`/`fetchBoardStatus`/`loadLanesConfig` so a test can prove every step -- the label composed into argv, the lane derivation, the board-add call, the Status move, and the read-back -- without spawning a real `gh`, reaching GitHub, or reading a real `docs/lane-ownership.json`.
 * @param dependencies.declaration `declaration` (#4078) is the project's `tracker`, `code` and `dora` lists, which `rowTracker` reads
 * @param dependencies.roadmapItems the roadmapItems
 * @param dependencies.roadmapField the roadmapField
 * @returns the process exit code
 */
export function createIssue(argv: string[], dependencies: CreateIssueSeams = {}): number {
  const context = mergeIssueDependencies(dependencies);
  const checked = checkFilingArguments(argv, sessionFromArgv(argv));
  if ("refusal" in checked) return printRefusal(checked.refusal);
  const chosen = trackerForFiling(argv, checked.body, context.declaration);
  if ("refusal" in chosen) return printRefusal(chosen.refusal);
  if (chosen.note !== null) process.stderr.write(`${chosen.note}\n`);
  const planned = planIssue(argv, context, { body: checked.body, session: checked.session, tracker: chosen.tracker });
  if (typeof planned === "number") return planned;
  return fileIssue(planned, context);
}
