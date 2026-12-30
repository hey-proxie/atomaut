/**
 * One subject a wake names, read as far as the budget and its validator allow.
 */

import { isSpent } from "../github-budget.ts";
import { readGithubEvents } from "../github-events.ts";
import type { KeptValidators, NamedFailureInput, NamedOutcome, NamedPath, NamedRead,ReplayOptions } from "./named-subject.types.ts";
import { pullEventsOf } from "./pull-events.ts";
import { nameOf } from "./wake-subjects.ts";
import type { Named } from "./wake-subjects.types.ts";

/**
 * The answer already in hand for `path`, so a read that was made once to ask a question is not made again to answer it.
 * @param replay the answer in hand and the read it answers
 * @param replay.path the one-argument read whose answer is held
 * @param replay.reply the reply already got for that read
 * @param replay.gh the function that makes every other read
 */
const replaying = ({ path, reply, gh }: ReplayOptions) => (commandArguments: string[]) => (commandArguments.length === 1 && commandArguments[0] === path ? reply : gh(commandArguments));

/** What of GitHub's reading of a subject a run may take as read: `unchanged(path)` is true when the run got a 304 for it, `forget(path)` drops the validator of a subject whose reading did not finish. */
export const NO_VALIDATORS: KeptValidators = { unchanged: (_path: string) => false, forget: (_path: string) => {} };

/**
 * The repository a named subject lives in: the row repository unless the wake named another of the owner's.
 * @param asked the subject and the row repository
 * @param asked.subject the row or pull request named
 * @param asked.rowRepo the repository of the rows, as owner/name
 */
const repositoryOfNamed = ({ subject, rowRepo }: NamedPath) => (subject.repo === null ? rowRepo : `${rowRepo.split("/", 1)[0]}/${subject.repo}`);

/**
 * The path of the record a subject's reading starts from, which is the key its validator is kept under: `pulls/N` for a pull request, `issues/N` for a row.
 * @param asked the subject and the row repository
 * @param asked.subject the row or pull request named
 * @param asked.rowRepo the repository of the rows, as owner/name
 */
const recordPathOf = ({ subject, rowRepo }: NamedPath) => `repos/${repositoryOfNamed({ subject, rowRepo })}/${subject.isPull ? "pulls" : "issues"}/${subject.number}`;

/**
 * One subject a wake names, read as far as the budget allows: what it could not reach is listed as unread, and what GitHub refused as failed.
 * @param subject the row or pull request a wake named
 * @param reading the repository, the reader, the rows already filed, the validators, and the lists the outcome is added to
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.gh the budgeted gh reader
 * @param reading.filedRows the rows whose filed event the store holds
 * @param reading.validators the kept validators
 * @param reading.events the events read so far
 * @param reading.unread the subjects not reached
 * @param reading.failed the subjects that could not be read, with the reason
 */
export function readOneNamed(subject: Named, { rowRepo, gh, filedRows, validators, events, unread, failed }: NamedOutcome) {
  try {
    if (gh.stopped) {
      unread.push(nameOf(subject));
      return;
    }
    events.push(...readNamed({ subject, rowRepo, gh, filedRows, validators }));
  } catch (error) {
    recordNamedFailure(subject, error, { rowRepo, validators, unread, failed });
  }
}

/**
 * What a reading of one subject that threw leaves behind: its validator is forgotten, and the subject is listed as unread when the budget stopped it, else as failed.
 * @param subject the row or pull request a wake named
 * @param error what the reading threw
 * @param reading the repository, the validators, and the lists the outcome is added to
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.validators the kept validators
 * @param reading.unread the subjects not reached
 * @param reading.failed the subjects that could not be read, with the reason
 */
function recordNamedFailure(subject: Named, error: unknown, { rowRepo, validators, unread, failed }: NamedFailureInput) {
  validators.forget(recordPathOf({ subject, rowRepo }));
  if (isSpent(error)) unread.push(nameOf(subject));
  else failed.push({ subject: nameOf(subject), message: String((error as Error).message) });
}

/**
 * A ROW whose own record answers 304 and whose `filed` event the store holds has nothing new in its timeline: every event the store takes from it (a label, a claim comment, a close) moves the
 * issue's ETag, so its timeline read (51 of the 105 calls a map render spent on the subjects the wakes name, #4097) is skipped. A pull request is read whole: a check-run finishing moves no ETag of the pull request.
 * @param reading the subject to read and what is kept of it
 * @param reading.subject the row or pull request a wake named
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.gh the reader of gh api answers
 * @param reading.filedRows the rows whose filed event the store holds
 * @param reading.validators the kept validators
 */
function readNamed({ subject, rowRepo, gh, filedRows, validators }: NamedRead) {
  if (subject.isPull) return pullEventsOf({ pull: { number: subject.number, repo: repositoryOfNamed({ subject, rowRepo }) }, rowRepo, gh });
  const path = recordPathOf({ subject, rowRepo });
  const reply = gh([path]);
  if (validators.unchanged(path) && filedRows.has(subject.number)) return [];
  return readGithubEvents({ rows: [subject.number], prs: [], repo: rowRepo, gh: replaying({ path, reply, gh }) });
}
