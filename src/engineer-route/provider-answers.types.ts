/** The request body as the provider was sent it, read for its questions, whatever each one is. */
export type RequestQuestions = { questions: object };

/** The request body as the provider was sent it, with each question's type and criteria. */
export type TypedQuestions = { questions: Record<string, { type: string; criteria: unknown }> };
