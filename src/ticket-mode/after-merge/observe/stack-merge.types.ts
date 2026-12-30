// @ts-check
/** What a window read: `passed` is the evidence of the bot's settle that passes it, `people` what the handoff adds about the settles of people (empty when there were none). */
export type StackReading = Readonly<{ passed: string } | { people: string }>;

/** A repository a `stack-merge` check watches, and the earliest time a watch of it began. */
export type StackWatch = Readonly<{ repository: string; since: number }>;

