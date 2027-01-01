/** The lines one source of a round's feedback writes about a pull request. */
export type FeedbackSource = () => readonly (string | undefined)[];
