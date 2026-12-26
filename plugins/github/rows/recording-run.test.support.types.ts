/** A function that answers a `gh` argument list with what it should print. */
export type AnswerFunction = (commandArguments: string[]) => unknown;

/** What a recording answers: a fixed answer, a refusal, or a function of the argument list. */
export type RecordedAnswer = unknown | Error | AnswerFunction;
