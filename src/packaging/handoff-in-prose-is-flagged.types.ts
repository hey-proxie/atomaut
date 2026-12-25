/** The comment body a test raises, and the prose evidence (rows filed and labels applied) the audit reads beside it. */
export type RaisedInput = { body: string; evidence?: any };

/** A row a test files during the day of the read: who filed it, when, and its text. */
export type DayFiling = { author: string; createdAt: string; text: string };

/** What a test gives the day's read: the org comments on the rows, the rows filed in the day, and the comment bodies already on the record row. */
export type DayInput = { comments: any[]; created?: DayFiling[]; table?: string[] };
