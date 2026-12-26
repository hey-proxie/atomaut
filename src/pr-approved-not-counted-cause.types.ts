/** One filed order as the approval-cause test reads it: the session it goes to, its cause and the key it is filed under. */
export type Order = { session: string, fallback?: string, cause: string, causeKey: string, discriminator: string, prompt: string };
