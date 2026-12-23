#!/usr/bin/env node
// @ts-check
/**
 * Says the head lacks main's tip when the count of commits main has that it does not is above zero.
 * The clock cannot answer this, since a run can finish after main's tip was committed while the branch still lacks that commit.
 * The count is behind_by from the compare API, not mergeStateStatus, which reads CLEAN for a PR nothing ever tested.
 * The message is kept apart from the clock check's PREDATES message, because old runs and a tree without the tip are different faults.
 * It is advice for a person, never a required CI refusal: with strict protection off, nearly every open PR is behind main.
 * @param behindBy how many commits main has that this head does not, or null when unknown
 */
export function ancestryReason(behindBy: number | null): string[] {
  if (behindBy === null || behindBy === 0) return [];
  return [`THIS HEAD DOES NOT CONTAIN main's TIP — it is ${behindBy} commit(s) behind.\n`
    + "  Whatever ran, ran against a tree missing that work, so it cannot say the two go together. This is\n"
    + "  NOT the same as the runs being old: they may be minutes fresh and still have tested a base that\n"
    + "  no longer exists. Update the branch and let it re-run."];
}
