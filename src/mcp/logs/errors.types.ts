/** A stand-in server that can be closed when the test ends. */
export type ClosableServer = { close: () => void };

/** The address a stand-in server listens on, by its port. */
export type ListeningAddress = { port: number };

/** A JSON body that carries one sentence, as the board's refusals do. */
export type ErrorSentence = { error: string };

/** The answer of `--json`: the errors the list holds, each with its count. */
export type ErrorsJson = { errors: { total: number }[] };

/** The options of the journal stand-in: the error its read throws, when it is to fail. */
export type JournalOptions = { fails?: Error };
