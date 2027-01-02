/** A pull request's head whose reviewer's start is being noted. */
export type RefusedHead = Readonly<{ url: string; head: string }>;

/** A refusal the board says: since when the start has been refused (epoch ms), and the last refusal's words. */
export type StandingRefusal = Readonly<{ since: number; words: string }>;

/** What the clock keeps of a pull request: the head refused, beside what is said of it. */
export type Standing = StandingRefusal & Readonly<{ head: string }> & { asked?: string };

/** What a look found of a refused start: the refusal's words, if any, and whether the refusal is over without one. */
export type LookedRefusal = Readonly<{ refusal: string | null; isOver: boolean }>;
