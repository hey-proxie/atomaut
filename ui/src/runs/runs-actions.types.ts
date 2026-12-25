/** A ticket as the test reads its key. */
export type TicketKeyField = { key: string };

/** A post the stand answers with: a function that takes no argument. */
export type PostHandler = () => unknown;

/** The setter a test keeps its answer in: it takes whatever the answer is. */
export type AnswerSetter = (value: unknown) => void;
