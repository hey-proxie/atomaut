/** What a finished run is made from: its ticket's key and branch, and the pull request it holds. */
export type FinishedRunInput = Readonly<{ key: string; branch: string; url: string }>;

/** An action whose log is captured by {@link logged}. */
export type LoggedAction = () => Promise<void>;
