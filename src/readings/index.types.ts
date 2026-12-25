/** A fixture the test does not spell out, whose fields the module under test reads one by one. */
export type UntypedFixture = any;

/** The two commits a range read is asked about: the base the reading starts from and the head it ends at. */
export type RangeArguments = { base: string; head: string };

/** A comment on a claim test's row: its text, when it was posted, and who posted it when someone did. */
export type ClaimComment = { body: string; createdAt: string; author?: { login: string } };
