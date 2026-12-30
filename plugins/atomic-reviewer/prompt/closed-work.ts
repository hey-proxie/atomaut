// @ts-check
import { cut } from "./quoted-text.ts";

/** The most of the closed-work list the prompt quotes: a longer one is cut, and says so. */
const CLOSED_WORK_LIMIT = 16_000;

/**
 * What a first review is told when the ticket's earlier pull requests were closed without merging, with work not on their base (A11-249): the list, one line per commit and file, and the rule that the pull request body's
 * `## Work from closed pull requests` section accounts for each. Nothing when the ticket has none, so a prompt without closed work is the one it was.
 * @param closedWork the list of closed work, one line per commit and file, or undefined when there is none
 */
export const closedWorkWords = (closedWork: string | undefined): string => (closedWork === undefined ? ""
  : `The ticket's earlier pull requests were closed without merging, and held this work, which is not on their base:\n\n${cut(closedWork, CLOSED_WORK_LIMIT)}\n\n`
    + "The pull request body's `## Work from closed pull requests` section must say, for each commit and file, carried over (where) or dropped (why). Check each claim against the diff. "
    + "Each item the section leaves out, and each `carried over` the diff does not show, is a finding.");
