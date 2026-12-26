/** A row as `readClosedAnswerRows` returns it. */
export type Row = { number: number, state?: string, labels: { name: string }[] };

/** A subject the fake code host holds: an issue or a pull request, with its number, state and labels. */
export type Subject = { kind: "issue" | "pr", number: number, state: "OPEN" | "CLOSED" | "MERGED", labels: string[] };

/** The switches of the fake code host: the one read it refuses, and whether the label filter is switched off. */
export type FakeGitHubOptions = { refuse?: "issue" | "pr" | "label" | "", ignoreLabelSearch?: boolean };

/** One closed read the fake code host was asked: its kind and the label names it was asked for. */
export type RecordedAsk = { kind: string; names: string[] };

/** An answer-owed order as `answerOrders` gives it: the session, the discriminator and the prompt. */
export type OwedOrder = { session: string, discriminator: string, prompt: string };

/** An answer-owed order read for its prompt alone. */
export type PromptOrder = { prompt: string };

/** An answer-owed order read for its session and prompt. */
export type SessionPromptOrder = { session: string, prompt: string };
