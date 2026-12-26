/** What a test of the requeue sets up in the fake world: the run log, the changed files, the queue's entries, the groups, or an arm refusal. */
export type RequeueWorld = { log?: string; changed?: string[]; entries?: number; groups?: { head_branch: string; conclusion: string | null; created_at: string }[]; armRefused?: boolean; };

/** A comment the fake code host records on a pull request. */
export type PostedComment = { kind: string; text: string };
