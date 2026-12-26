/** Test support: the pull requests number 149 that `pr-hold-any-declared-repository.test.ts` and its end-to-end file start from. */
import type { FakePr, Repos } from "./pr-hold-any-declared-repository.test.support.types.ts";

export const FIRST = "a11ign/a11ign";
export const KEYED = "a11ign/agent-org";
export const PR = "149";
export const heldPr = (): FakePr => ({ labels: ["hold:ceo", "rearm-on-release"], comments: [], armed: false });
export const BOTH_HELD = (): Repos => ({ [FIRST]: { prs: { [PR]: heldPr() } }, [KEYED]: { prs: { [PR]: heldPr() } } });
