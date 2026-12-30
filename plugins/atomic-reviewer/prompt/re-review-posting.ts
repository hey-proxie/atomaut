// @ts-check

/**
 * How the verdict of a re-review posts, per `roleFile`, over the `standing` block it answers: the door accepts an approval that names it, and refuses a second block.
 * @param roleFile the reviewer's role file
 * @param standing the review the verdict answers
 */
export const answeredBlockWords = (roleFile: string, standing: string): string => `Review it per ${roleFile} and post the verdict as it says, with this difference. A \`convinced\` verdict is an approval whose body names the standing review on a line after the verdict line: `
  + `"Corrects review: ${standing}", with the backticks as written. That is the one second review the verdict door accepts at this patch. A \`not convinced\` verdict is refused by the door at this patch (exit 3), and that refusal is `
  + "the expected end: the standing review stays as it is, and you post nothing more. The refusal does not lose your verdict. The door keeps a copy of your verdict file beside it, and the board reads it: it records your reasons on the pull request and in the run's log, "
  + "and sends the stand-off to the planner or the worker, who must meet them. So write every reason you still hold in the verdict file, each one concrete enough to act on, at the top of your checkout and never in `/tmp` (the board reads it only there), and leave the file where it is: do not delete it. A `needs a decision` verdict is refused at this patch the same way: leave its file where it is too, and the board reads it and puts it before a person.";

/**
 * How the verdict of a re-review posts, per `roleFile`, when the review it answers is this reviewer's own `needs a decision` comment (HEY-82): the door counts no comment, so it refuses none.
 * @param roleFile the reviewer's role file
 */
export const answeredAskWords = (roleFile: string): string => `Review it per ${roleFile} and post the verdict as it says. Your earlier review was a comment, which neither approves nor blocks, so the door takes your verdict at this patch: `
  + "`convinced`, `not convinced`, or `needs a decision` again when the decision is still owed.";
