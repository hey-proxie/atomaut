/** A secret as the program holds it: it reveals its value only where it must, and scrubs or prints it as a placeholder everywhere else. */
export type Secret = { reveal(): string; scrub(text: string): string; toString(): string; toJSON(): string };

/** The options a refusal may carry, such as the error that caused it. */
export type SecretFileRefusalOptions = { cause?: unknown; };

/** The settings a secret file is read with: the owner the file must have. */
export type SecretReaderOptions = { uid?: number; };

/** An error that may carry a system error code, such as `ELOOP`. */
export type ErrorWithCode = { code?: string; };

/** Any function that returns a promise, whatever it takes. */
export type AnyAsyncFunction = (...arguments_: never[]) => Promise<unknown>;

/** A call a test makes that may throw, whose outcome the test reads. */
export type ActionUnderTest = () => unknown;
