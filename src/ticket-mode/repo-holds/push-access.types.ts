import type { ArchiveState } from "../../plugins/contracts/code-host/repository-access.types.ts";

/** What was last heard of a repository: when, and the answer. */
export type Reading = Readonly<{ at: number; answer: boolean | null }>;

/** What the host said of a refused repository's archive state: the state, `"unanswered"` when it could not say, and `"unsupported"` when it has no such read. */
export type ArchiveHeard = ArchiveState | "unanswered" | "unsupported";

/** What the host said of one repository: the name asked about, the name it has now, whether the board can push there, and, for one it cannot, whether it is archived. */
export type Heard = Readonly<{ configured: string; current: string; can: boolean; archive?: ArchiveHeard }>;

/** The name a repository was read to be called, and when: null when the host could not say. */
export type NameReading = Readonly<{ at: number; current: string | null }>;

/** What a fake code host answers the push question with, as a test gives it. */
export type PushQuestionAnswer = () => Promise<boolean>;
