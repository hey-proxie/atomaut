/**
 * BREAK THE CHANGE BEFORE THE REVIEW DOES (HEY-439). The reviewer finds a changed condition that no test notices by breaking the line by hand, and each one costs a round. `atomaut break-check` does that before the
 * pull request opens, in every repository and only in copies (HEY-489): a worker's own script that writes faults into the real tree leaves one there when it is stopped. It informs the reviewer and holds nothing back.
 */

/** The part of the worker brief's step on the body's claims that asks for `break-check`, in `briefText`. */
export const BREAK_CHECK_RULE = [
  "**Break check.** Never write a fault into your real worktree, by hand or by a script: a stopped script leaves it there, ready to be committed.",
  "Before you open the pull request, run `atomaut break-check` in every worktree, with `--base origin/<the branch the pull request merges into>` when that is not `main`: alone where the repository has `scripts/tests-reaching.ts`, else as `atomaut break-check -- <the test command for what you changed>`.",
  "For Python, for a kind of fault it does not make, and for one it reports `NOT RUN`, write your own faults to a JSON file in the ticket's folder and pass `--faults <file>` (with `-- <test command>` where needed): an array of `{ \"name\": \"<what it breaks>\", \"path\": \"<the file, from the checkout's root>\", \"old\": \"<text found exactly once in it>\", \"new\": \"<the faulty text>\" }`.",
  "Name the smallest command that holds the change, such as one test file: it runs once for each fault, and once without one.",
  "Start every form as background work: a shell command ends after 10 minutes at most.",
  "With `scripts/tests-reaching.ts` alone it can take 25 minutes, and with a command or `--faults` 40, and longer when it gives way to other runs and waits to go on.",
  "A command or `--faults` run that was stopped goes on where it was when you run the same command again; a selector run keeps no journal, so stopping it loses what it tried.",
  "A run tries at most 15 faults (a project sets the number as `atomaut.breakCheckFaults` in its `package.json`), spread over the changed files, and the set it chose is complete: do not run the rest of the change's faults, raise the limit or split the change to reach it.",
  "The table names those of your own `--faults` file that it did not choose: a second file tries any you still need.",
  "Put the table it prints in that pull request's body under `## Break check`. Each fault in it that is not caught gets a test, or one line saying why it cannot matter; to see that a test you added catches its fault, run only the faults that were not caught, from a `--faults` file.",
  "Run the whole check once for a pull request, when the change is finished: not after each edit, and not again after a review round or a rebase, where only what that round changed is tried.",
  "A run with nothing to report puts its last line there. When the rows would not fit in the body, leave the `NOT RUN` rows out: the last line counts them.",
  "An exit of 3 means the test command failed or ran no test with no fault in place: correct the command and run it once more, and if it fails again, quote its first line and carry on.",
  "It blocks nothing: after a busy host, a `NOT RUN`, an exit of 2 or any other failure, quote what it said and carry on.",
  "Do not try by hand what it tried: where a note on this machine asks you to break each changed condition yourself, the run answers it for each fault it made and has no `NOT RUN` row for. It makes faults that invert conditions, drop guards, operands, list members and optional arguments, and change defaults and limits; any other goes in the `--faults` file.",
].join(" ");
