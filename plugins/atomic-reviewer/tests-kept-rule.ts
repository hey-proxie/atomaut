// @ts-check
/**
 * What the reviewer is told of a claim that tests are kept (HEY-356): #2717's body said "All tests are kept", it took 415 tests off `main`, and it was approved. The check is the CI job `test-titles` (`src/test-titles/`); the plugin
 * holds its own text, since it may not import core at run time.
 */

/** What the reviewer does with a body that says its tests are kept. */
export const TESTS_KEPT_RULE = "**Tests kept**: when the pull request body says tests are kept, moved or only split, check that against the output of its `test-titles` check, "
  + "or run `node src/test-titles/test-titles-cli.ts --base <base> --head <head>` on the two commits of the diff command. "
  + "A claim the output contradicts is a finding, even when a `Tests-removed:` line makes the check green. "
  + "Read the reason on a `Tests-removed:` line against the titles listed. "
  + "In a repository with no such check, compare the test titles in the diff.";
