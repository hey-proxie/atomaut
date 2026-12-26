/** What the release-commit reader is given for one repository: its tags and its attestations. */
export type ReleaseCommitFakes = { tags?: Record<string, string>; attestations?: Record<string, unknown> };
