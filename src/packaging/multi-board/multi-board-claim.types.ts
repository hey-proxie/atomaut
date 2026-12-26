/** The asking row of a fake world: the repository it lives in and its number. */
export type AskingRow = { repo: string; number: number };

/** What a fake world is built from: the asking row's body, each repository's open pull requests, the repositories whose list fails, and the asking row. */
export type FakeWorldSpec = { region: string; prs: Record<string, object[]>; failing?: string[]; row?: AskingRow };

/** A pull request read from a repository other than the first, tagged with that repository. */
export type TaggedPull = { repo?: string; repoKey?: string };

/** A claim that was refused, with the reason it gives. */
export type RefusedClaim = { reason: string };
