/** The stage a mint stopped at, so a failure says whether the key, the app or the installation is wrong. */
export type MintStage = "key" | "installation" | "token";

/** The options of {@link AppTokenFailureError}: the error that caused it. */
export type FailureOptions = { cause?: unknown };
