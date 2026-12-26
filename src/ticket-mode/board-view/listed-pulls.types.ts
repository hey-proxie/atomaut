/** A pull request as the board names it: its address. */
export type UrlHolder = Readonly<{ url: string }>;

/** A run's record as the listed open pull requests read it: its outcome and review pull requests, and the state of each pull request by address. */
export type ListedPullsEntry<T extends UrlHolder> = Readonly<{ outcome?: Readonly<{ kind: string; prs?: readonly T[] }>; review?: readonly T[]; pullStates?: Readonly<Record<string, string>> }>;
