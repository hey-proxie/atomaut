// @ts-check
/**
 * What `check_in` says of a removal the board judged the change did not cause (HEY-545, HEY-679). PURE: it reads no file, network or clock.
 */
import { timeOf } from "../../lib/values/time-of.ts";
import { ARM_CONFIRM_MS } from "../pr-state-machine/merge-queue-types.ts";
import { causeWords, isSpent, spentWords } from "./causes.ts";
import type { QueueReturn } from "./queue-returns.types.ts";

/** What `check_in` says of a kept `entry` at `now`, or null when its removal is the change's to answer: the sentence, and by `returned`, `at` and `why` whether the board put the pull request back. */
export function toldOfReturn(entry: QueueReturn, now: number): string | null {
  const words = causeWords(entry);
  if (words === null) return null;
  const { returned, at, why } = entry;
  if (returned?.after === at) return `${words}; ${putBackWords(entry, returned.at, now)}`;
  if (isSpent(entry)) return `${words}; ${spentWords(entry)}`;
  return why === undefined ? words : `${words}; not put back: ${why}`;
}

/** What is said of the put-back of an entry asked at `asked`, once only for `unstarted` jobs: after {@link ARM_CONFIRM_MS} a pull request still listed as unqueued at `now` was armed by no ask. */
function putBackWords({ unstarted }: QueueReturn, asked: number, now: number): string {
  const at = `${timeOf(asked).slice(11, 16)}Z`;
  if (unstarted !== undefined) return `put back once at this head at ${at}`;
  return now - asked < ARM_CONFIRM_MS ? `put back at ${at}` : `the arm bot was asked at ${at} and it is still out: queue it by hand`;
}
