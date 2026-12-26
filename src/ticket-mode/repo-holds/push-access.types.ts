/** What was last heard of a repository: when, and the answer. */
export type Reading = Readonly<{ at: number; answer: boolean | null }>;

/** What the host said of one repository: the name asked about, the name it has now, and whether the board can push there. */
export type Heard = Readonly<{ configured: string; current: string; can: boolean }>;

/** The name a repository was read to be called, and when: null when the host could not say. */
export type NameReading = Readonly<{ at: number; current: string | null }>;

/** What a fake code host answers the push question with, as a test gives it. */
export type PushQuestionAnswer = () => Promise<boolean>;
