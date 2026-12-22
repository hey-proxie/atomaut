// @ts-check
/**
 * Where the atomic reviewer searches (HEY-292): a reviewer's `rg` over the folder of all clones and the folder of all reviews held the host's disk for nine minutes, after its verdict was posted. The plugin holds its own text,
 * since it may not import core's `SEARCHES_LINE` at run time and that line speaks of a worker's worktree and budget. `search-rule.test.ts` holds the two together.
 */

/** What the reviewer is told about where it searches. */
export const SEARCH_RULE = "**Searches**: search inside your own checkout, never the folder that holds the clones, the folder that holds all reviews, or your home. To read another repository, open the file you need by its path, "
  + "or search one narrow folder of it. Stop a search you no longer need before you post your verdict: the board ends whatever you leave running.";
