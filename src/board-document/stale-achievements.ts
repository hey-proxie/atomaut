/**
 * The refusal to render an edition that cites an achievement whose issue has moved since the claim was written.
 */

import { achievementsWhoseWorldMoved, issues } from "../board/board-data.ts";
import type { RecordedAchievement } from "../board-data/recorded-entries.types.ts";
import { CommandStopError } from "../lib/processes/command-end.ts";

/**
 * REFUSE, DO NOT WARN, and the reason is the render itself: this document is produced at 08:00
 * unattended. A warning in a log nobody reads is exactly how the false sentence would have shipped —
 * which it nearly did (#90), and was caught only because a person happened to re-read it.
 *
 * The refusal names the entry, its claim and what moved, so re-affirming is a ten-second act rather than
 * an investigation. `--allow-dirty-read-set` deliberately does NOT override it: that flag is about which
 * COPY of the read set is quoted, and this is about whether a quoted sentence still describes the world.
 * It runs before the markdown is built, because a stale claim should not be rendered at all and this is the cheaper refusal.
 * It compares when an issue closed as well as whether it did, because the moment it moved is part of the question.
 * @param achievements the achievements the edition cites
 */
export function refuseStaleAchievements(achievements: RecordedAchievement[]) {
  const moved = movedAchievements(achievements);
  if (moved.length > 0) throw new CommandStopError(movedReason(moved), 1);
}

/**
 * The achievements whose written claim has outlived the issue it cites, or none when nothing is cited.
 * @param achievements the achievements the edition cites
 */
function movedAchievements(achievements: RecordedAchievement[]) {
  const cited = achievements.map((a) => a.issue).filter((n) => n !== undefined);
  if (cited.length === 0) return [];
  const issueState = Object.fromEntries(
    issues().map((i) => [String(i.number), { state: i.state, closedAt: i.closedAt ?? null }]));
  return achievementsWhoseWorldMoved({ achievements, issueState });
}

/**
 * The achievements that moved, each with its claim and what moved, and how to re-affirm them.
 * @param moved the achievements whose world moved
 */
function movedReason(moved: ReturnType<typeof movedAchievements>): string {
  return [
    `REFUSING to render: ${moved.length} achievement(s) in docs/board/reported/ have `
      + "outlived what they were written against. Section 3 is the one part of this document no gate "
      + "computes, so it is also the one nothing re-checks -- and an entry that is true when written stays "
      + "in the file after it stops being true.\n",
    ...moved.map(({ index, claim, why }) => `  achievements[${index}]  ${claim}\n      ${why}\n`),
    "This does NOT say the claims are false -- it says nobody has looked since the world "
      + "moved. Re-affirm an entry with an `affirmed` field saying why it still stands, or retire it.",
  ].join("\n");
}
