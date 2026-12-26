/** The callback a stand-in program starts with: its error, its output, and its error output. */
export type Done = (error: unknown, stdout: unknown, stderr: unknown) => void;

/** What starts a program with the callback it is given. */
export type CallbackStart = (done: Done) => void;

/** One call that is made either for real or to a stand-in, and whose outcome is compared. */
export type Attempt = () => unknown;
