/** The word a verdict line names: the two verdicts the door is asked to post in these tests. */
export type VerdictWord = "needs a decision" | "convinced";

/** A review in the `reviews.json` the `gh` stand-in answers from: when it was submitted, its state, the commit it was written at, and its body. */
export interface RepeatDoorReview { when: string; state: string; commit: string; body: string | null }

/** The result of one door run: its exit status, the `gh` calls it made, and its standard error. */
export interface RepeatDoorRun { status: number | null; calls: string[]; stderr: string }

/** One door run laid out for the repeat tests: the verdict it is asked to post, its file, and the reviews and reads it answers with. */
export interface RepeatDoorScenario {
  /** The verdict the door is asked to post, and its file's whole text. */
  verdict: "needs-decision" | "convinced" | "not-convinced";
  file: string;
  reviews?: RepeatDoorReview[];
  failingReviews?: true;
  /** The reviewer instance the door runs for (`ATOMAUT_INSTANCE`), whose claim on the head it finishes. */
  instance?: string;
}
