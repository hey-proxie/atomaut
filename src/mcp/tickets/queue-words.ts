// @ts-check
import type { LastQueueRemoval } from "../../plugins/contracts/code-host-unqueued.types.ts";

/** Why the merge queue removed a pull request (`reason`), with who did (`by`) when it was not the queue. PURE. */
export const reasonWords = ({ reason, by }: LastQueueRemoval): string => (by === null ? reason : `${reason}, by ${by}`);

/** The words for a head that moved since the removal (`headMoved`), or nothing. PURE. */
export const movedWords = ({ headMoved }: LastQueueRemoval): string => (headMoved ? "; the head moved since" : "");

/** What to do for pull request `number` of `repository` whose head has no check run: the two things that start its checks. PURE. */
export const startChecksWords = (repository: string, number: number): string => `\`gh pr update-branch ${number} -R ${repository}\`, or a new commit, starts the checks`;
