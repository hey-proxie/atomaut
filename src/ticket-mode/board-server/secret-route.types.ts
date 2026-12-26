/** A call's answer with the stderr the instance wrote while the call ran. */
export type StderrCapture<T> = { value: T; log: string };

/** A piece of work whose answer is awaited. */
export type AsyncWork<T> = () => Promise<T>;

/** The function that puts back the stderr writer a capture replaced. */
export type StderrRestore = () => void;

/** The answer of the plugin secret route once the secret is stored: the plugin's checks. */
export type ChecksAnswer = { checks: unknown };

/** The answer of a route that refused a request: the refusal's words. */
export type ErrorAnswer = { error: string };
