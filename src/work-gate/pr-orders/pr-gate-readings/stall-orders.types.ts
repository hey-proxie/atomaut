/** A `pr-…` order a stalled or conflicted pull request produces: its session, cause, subject, discriminator, prompt and key. */
export type StallOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; };

/** The words of a conflict order: the owner's standing and ownership sentence. */
export type ConflictWords = { session: string; standing: string; ownership: string; };

/** The inputs of `conflictPrompt`: the pull request, its short head, and the standing and ownership sentences. */
export type ConflictPromptInput = { pr: any; head8: string; standing: string; ownership: string; };
