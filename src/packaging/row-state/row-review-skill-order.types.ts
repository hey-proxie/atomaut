/** A reviewer order as these tests read it: its cause, and the prompt it carries. */
export type ReviewerOrder = { cause: string; prompt: string };

/** An order as the tests compare it across two readings: its prompt, and the key and discriminator that name it. */
export type KeyedOrder = { prompt: string; causeKey: string; discriminator: string };

/** The one reading the reviewer prompt depends on: whether the `row-review` skill flag is on. */
export type RowReviewSkillReading = { rowReviewSkill: boolean };
