/**
 * One lane of the project's lanes file: the paths it owns, the role that owns them, and whether it protects review only.
 * `reviewOnly` marks a lane that protects REVIEW, not AUTHORSHIP: a Region that touches only this lane is anybody's row, and the owner's own login is the one that may not author the PR.
 */
export type Lane = {lane: string, owner: string, branchPrefixes: string[], paths: string[], why: string, except?: string[], exceptWhy?: string, reviewOnly?: boolean};

/** The lanes file's contents: its lanes. */
export type LanesFile = { lanes: Lane[]; };

/** A lanes file as it may be read, before it is known to be well formed: its lanes may be absent. */
export type LanesFileDraft = { lanes?: Lane[] } | null | undefined;

/** The verdict on one pull request's authorship: clear, or refused or unanswerable for a stated reason. */
export type AuthorshipVerdict = { kind: "clear"; } | { kind: "refused" | "cannot-ask"; why: string; };

/** The pull request and how to ask about it: its number, its repository, its author, the caller's `gh` runner and the lanes to judge by. */
export type AuthorshipArguments = {
  number: string; repo: string; author: string | null | undefined; run: (ghArguments: string[]) => string;
  lanes?: LanesFile | null;
};

/** The authorship read's inputs: the same as `AuthorshipArguments`, with the lanes already settled. */
export type ReadAuthorshipArguments = {
  number: string; repo: string; author: string | null | undefined; run: (ghArguments: string[]) => string; lanes: LanesFile | null;
};

/** The inputs of the lane authorship refusal: who opened the pull request, the paths it changes and the lanes. */
export type LaneRefusalArguments = { author: string | null | undefined; files: readonly string[]; lanes: LanesFile | null; };
