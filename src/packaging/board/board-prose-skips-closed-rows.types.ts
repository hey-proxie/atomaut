/** A comment on a row, read for the row's state when the fixture sets one. */
export type CommentedRow = { body: string; state?: string };

/** A comment the fixture posts on a row: the row's number and the comment's text. */
export type PostedComment = { number: number; body: string };

/** An issue the day's listing shows, with its number and its state. */
export type DayIssue = { number: number; state: "open" | "closed" };

/** What the fixture holds for one day: the comments posted, and the issues the day lists. */
export type DayFixture = { comments: PostedComment[]; issues: DayIssue[] };
