/** Options of the board a test hints over: whether its pull request's checks are green. */
export type HintedBoardOptions = Readonly<{ green?: boolean }>;

/** The end of one read window a hint opened, run once by the test. */
export type WindowEnd = () => void;

/** One look of the webhook source at the queue, followed by a wait for its reads to settle. */
export type Look = () => Promise<void>;

/** What a look needs: where its log lines go, and how a read window is kept open. */
export type LookingDependencies = Readonly<{ log: (said: string) => void; later: (run: () => void) => void }>;
