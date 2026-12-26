/** A row already waiting on ceo, with its number and title. */
export type OpenRow = { number: number, title: string };
/** An open row of the answer-owed reader, as its session and cause key are read. */
export type AnswerOrder = { session: string, causeKey: string };
