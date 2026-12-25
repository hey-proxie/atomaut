/** Test support: the pull requests number 149 that `pr-hold-any-declared-repository.test.ts` and its end-to-end file start from. */

export const FIRST = "a11ign/a11ign";
export const KEYED = "a11ign/agent-org";
export const PR = "149";
export type FakePr = { labels: string[]; comments: string[]; armed: boolean };
/** The repositories' pull requests number 149, as the fake holds them before the command runs and as it holds them after. */
export type Repos = Record<string, { prs: Record<string, FakePr> }>;

export const heldPr = (): FakePr => ({ labels: ["hold:ceo", "rearm-on-release"], comments: [], armed: false });
export const BOTH_HELD = (): Repos => ({ [FIRST]: { prs: { [PR]: heldPr() } }, [KEYED]: { prs: { [PR]: heldPr() } } });
