/** An order the review-ordering check makes for a pull request, as these tests read it. */
export type Order = { session: string, fallback?: string, fallbackPrompt?: string, cause: string, causeKey: string, discriminator: string, prompt: string };
/** A pull request as the review-ordering tests build it: its fields by name. */
export type Pr = Record<string, unknown>;
