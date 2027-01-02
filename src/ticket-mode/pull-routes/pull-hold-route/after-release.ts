/** What follows a release, none of which undoes it: the comment, the ask of the arm bot and the review. */

import type { CodeHost } from "../../../plugins/contracts/code-host.types.ts";
import { firstLine } from "../../decisions/decision-route.ts";
import { HandReviewRefusalError } from "../../pool-reviewers/pool-review-by-hand/hand-refusal.ts";
import type { Answer } from "../index.types.ts";
import { approvalOf } from "../pull-arm-route/approval.ts";
import type { HoldTarget, Released } from "../pull-hold-route.types.ts";
import type { Ended } from "./after-release.types.ts";

/** The comment, the ask of the arm bot and the review of `target`, once its hold has `ended`. None of them undoes the release: each says what became of it. */
export async function released(target: HoldTarget, ended: Ended): Promise<Answer> {
  const { heading, stillHeld } = ended;
  const comment = await commentSaid(target, ended);
  const arm = stillHeld === null ? await armSaid(target) : "not asked, since it is still held";
  const review = await reviewSaid(target);
  const holder = { stillHeld, ...(ended.until !== undefined && { until: ended.until }) };
  return [200, { url: target.pull.url, key: target.key, heading, ended: ended.ended, ...holder, comment, arm, review } satisfies Released];
}

/** The comment that says what of the pull request of `target` has `ended`, its description perhaps still saying it is held. */
async function commentSaid(target: HoldTarget, ended: Ended): Promise<string> {
  try {
    return await commented(target.dependencies.codeHost, target.pull.url, commentWords(ended));
  } catch (error) {
    return `not posted: ${firstLine(error)}`;
  }
}

/** The comment's words: what was `ended`, what `stillHeld` it `until` what, and "released" only of a pull request nothing holds. PURE. */
function commentWords({ stillHeld, until, ended }: Ended): string {
  const stale = ended.length === 0 || ended.includes("its hold on purpose") ? " The \"Held until\" line in the description is from before the release." : "";
  if (stillHeld !== null) return `Still held: ${stillHeld}, which ${until}.${ended.length === 0 ? "" : ` The owner ended ${ended.join(" and ")}.`}${stale}`;
  return `Released from ${ended.join(" and ") || "its hold on purpose"} by the owner.${stale}`;
}

/** The release said in a comment (`words`) on the pull request at `url` through `codeHost`. */
async function commented(codeHost: CodeHost, url: string, words: string): Promise<string> {
  if (codeHost.commentOnPull === undefined) return "not posted: the code host cannot comment";
  await codeHost.commentOnPull(url, words);
  return "posted";
}

/** The arm bot asked when the head of the pull request of `target` is already approved, as `arm` asks it. */
async function armSaid(target: HoldTarget): Promise<string> {
  try {
    return await askedArmBot(target);
  } catch (error) {
    return `not asked: ${firstLine(error)}`;
  }
}

/** What became of asking the arm bot for the pull request of `target`. */
async function askedArmBot(target: HoldTarget): Promise<string> {
  const { dependencies: { codeHost }, pull, record } = target;
  if (codeHost.requestStackMerge === undefined) return "not asked: the code host cannot ask the arm bot";
  const approval = await approvalOf(codeHost, record);
  if ("reason" in approval) return "not asked: it is not approved yet, and is armed once it is";
  await codeHost.requestStackMerge({ repo: pull.repository, number: pull.number });
  return "asked";
}

/** The review of the pull request of `target` started, as `review` starts it. */
async function reviewSaid(target: HoldTarget): Promise<string> {
  try {
    return await startedReview(target);
  } catch (error) {
    if (!(error instanceof HandReviewRefusalError)) return `not started: ${firstLine(error)}`;
    return `not started now: ${error.message}. Where only checks not yet green keep it, it starts by itself once they are`;
  }
}

/** What the pool says of the review it is asked to start for the pull request of `target`. */
async function startedReview(target: HoldTarget): Promise<string> {
  const { dependencies, pull } = target;
  if (dependencies.review === undefined) return "not started: this board's pool starts no review by hand";
  dependencies.codeHost.refreshPull?.(pull.url);
  const { said } = await dependencies.review(pull.url, { restart: false });
  return said;
}
