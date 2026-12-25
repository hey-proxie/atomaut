/** A comment on a pull request, as the gate reads it: only its body is used here. */
export type PrComment = { body: string };

/** The cause one gate order was emitted for. */
export type OrderedCause = { cause: string };

/** The session one gate order is delivered to. */
export type OrderSession = { session: string };

/** The subject one gate order is about. */
export type OrderSubject = { subject: string };

/** The subject and session of one gate order, as the lane assertions compare them. */
export type SubjectAndSession = { subject: string; session: string };

/** One gate order as the reader tests take it: its cause, session, dedupe key and prompt. */
export type DecidedOrder = { cause: string; session: string; causeKey: string; prompt: string };

/** The route of one gate order: the session it goes to, its dedupe key and prompt. */
export type RoutedOrder = { session: string; causeKey: string; prompt: string };

/** A ready row, as the partition tests name it by its number alone. */
export type NumberedRow = { number: number };
