/** A row (a ticket) as the review reads it: its title and its body. */
export type Row = { title: string; body: string; };

/** A pull request as the review reads it: its title and body, and the two commits its diff runs between. */
export type PullRequest = { title: string; body: string; baseRefOid: string; headRefOid: string; };

/** The pull request, the row it closes and the diff, as they are written to the files the reviewer reads. */
export type WrittenInputs = { pr: PullRequest; row: Row; diff: string; };

/** The pull request and the row it closes, as an evaluation reads them. */
export type ReviewInputs = { pull: PullRequest; row: Row; };

/** The two commits a recorded pull request's diff runs between, as its `fixture.json` holds them. */
export type FixtureCommits = { baseRefOid: string; headRefOid: string; };

/** The row a pull request closes: its repository and its number. */
export type ClosedRow = { repo: string; number: number; };

/** The paths of the files a reviewer reads: the pull request, the row and the diff. */
export type WrittenPaths = { pullRequest: string; row: string; diff: string; };

/** How a recorded case is read: with its `decision.md` on the ticket when `isDecided`. */
export type RecordedCase = { isDecided?: boolean; };
