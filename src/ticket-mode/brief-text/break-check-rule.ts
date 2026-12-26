/**
 * BREAK THE CHANGE BEFORE THE REVIEW DOES (HEY-439). The reviewer finds a changed condition that no test notices by breaking the line by hand, and each one costs a round. `atomaut break-check` does that before the
 * pull request opens. It informs the reviewer and holds nothing back.
 */

/** The part of the worker brief's step on the body's claims that asks for `break-check`, in `briefText`. */
export const BREAK_CHECK_RULE = [
  "**Break check.** Before you open the pull request, run `atomaut break-check` in each worktree whose repository has `scripts/tests-reaching.ts`, with `--base origin/<the branch the pull request merges into>` when that is not `main`.",
  "It can take 10 minutes (the wait for the host, then 5 minutes of test runs), so give the command that long.",
  "Put the table it prints in that pull request's body under `## Break check`. Each fault in it that is not caught gets a test, or one line saying why it cannot matter; to see that a test you added catches its fault, run the command again.",
  "A run with nothing to report puts its last line there. When the rows would not fit in the body, leave the `NOT RUN` rows out: the last line counts them.",
  "It blocks nothing: after a busy host, a `NOT RUN`, an exit of 2 or any other failure, quote what it said and carry on.",
  "Do not repeat by hand what it tried: where a note on this machine asks you to break each changed condition yourself, a fault it caught answers that note. It gives a row only to a fault it did not catch, did not run or stopped at a limit (`caught`), so a fault of a kind it makes, in a file it did not leave out, that has no row was caught: it inverts conditions, drops guards, operands, list members and optional arguments, makes defaults always apply and moves limits by one.",
  "A fault you still make by hand, for one that was `NOT RUN` or that it does not make, runs as `atomaut budget run --name=hand-fault --single --memory=2G -- timeout <three times the unbroken run, in seconds> <test command>`, because a fault can make a loop endless and fill the host's memory. Where `budget run` can make a scope (Linux with systemd), its headroom makes that a limit of 4 GB; elsewhere nothing caps the memory, so make no fault there that could loop.",
].join(" ");
