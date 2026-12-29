// @ts-check
/**
 * The reviewer runs what proves the change, not the project's whole check (HEY-559): a reviewer's `check:changed`, which the checkout's `AGENTS.md` asks of workers, held cores and memory that other suites waited for, while CI ran the
 * same tests on the same head. The plugin holds its own text, since it may not import core's at run time. The reviewer's pre-tool hook refuses the command (`reviewer-gate/whole-check.ts`).
 */

/** What the reviewer is told about the checks it runs itself. */
export const WHOLE_CHECK_RULE = "**Checks**: run the acceptance command, the tests of the changed files by name, and a mutation of the changed lines. Do not run the project's whole check (`check:changed`, the full test suite or the full lint) "
  + "while the pull request's checks run it on this head, even where `AGENTS.md` tells you to: that line is for the worker. Read the pull request's checks for the rest. "
  + "A test run under the toolchain's rstest config passed only with exit code 0 and a `VERDICT pass` line: a run with no verdict, or one that was ended by a signal, is red, whatever its report says above that line. "
  + "An acceptance command that is `check:changed` counts as met when the pull request's checks are green at the head, one that waits only for your review or for a hold on merging aside: do not run it, and say in your verdict that it was taken as met.";
