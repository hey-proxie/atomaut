/**
 * The approval of a pull request at an equal patch (contract 4.3), as a test seeded the reviews, patch ids and verdicts of the fake's pull requests.
 */
import type { CodeHost } from "../../contracts/code-host.types.ts";
import type { EqualPatchApproval } from "../../contracts/equal-patch.types.ts";
import type { FakePull, Pulls } from "../repository/code-host-fake-state.types.ts";
import type { EqualPatchQuery } from "./code-host-fake-equal-patch.types.ts";

/**
 * The read of an approval at an equal patch (contract 4.3) over what a test seeded.
 * @param pulls every pull request the fake holds, by address
 * @param calls where each read is recorded
 */
export function equalPatchesOf(pulls: Pulls, calls: string[]): Required<Pick<CodeHost, "readEqualPatchApproval">> {
  return {
    async readEqualPatchApproval(url, head, reviewer) {
      calls.push(`readEqualPatchApproval ${url} ${head}`);
      return equalPatchApprovalOf(pulls.get(url), { url, head, reviewer });
    },
  };
}

/**
 * The `reviewer` account's approval at an equal patch (contract 4.3) over what a test seeded: its newest verdict at a commit other than the head whose `patchIds` entry equals the head's, when it is APPROVED. "none" when the
 * reviewer's newest review that is not COMMENTED was DISMISSED, that verdict is a block, or no verdict's patch equals the head's; null for a pull request the fake does not hold or whose patches it was not given, and for a commit the map does not name.
 * The newest verdict at an equal patch decides, so a block posted after the approval at the same patch carries nothing.
 * @param pull the pull request the fake holds, if it holds it
 * @param asked what is asked about it
 * @param asked.url the pull request's address
 * @param asked.head the commit whose approval is asked about
 * @param asked.reviewer the reviewer's login
 */
export function equalPatchApprovalOf(pull: FakePull | undefined, { url, head, reviewer }: EqualPatchQuery): EqualPatchApproval | "none" | null {
  if (pull?.patchIds === undefined) return null;
  const own = pull.reviews.filter((review) => review.author === reviewer && review.state !== "COMMENTED").toSorted((a, b) => b.at - a.at);
  if (own[0]?.state === "DISMISSED") return "none";
  const headId = pull.patchIds[head];
  if (headId === undefined) return null;
  const ids = pull.patchIds;
  const verdicts = own.filter(({ state, commit }) => (state === "APPROVED" || state === "CHANGES_REQUESTED") && commit !== head);
  const decisive = verdicts.find(({ commit }) => ids[commit] === undefined || ids[commit] === headId);
  return decisive === undefined ? "none" : carriedBy(url, decisive, ids[decisive.commit]);
}

/** What the deciding `review` of the pull request at `url` carries to the head; null when its patch `id` was not given. */
function carriedBy(url: string, review: FakePull["reviews"][number], id: string | undefined): EqualPatchApproval | "none" | null {
  if (id === undefined) return null;
  return review.state === "APPROVED" ? { commit: review.commit, review: `${url}#review-${review.at}`, at: review.at } : "none";
}
