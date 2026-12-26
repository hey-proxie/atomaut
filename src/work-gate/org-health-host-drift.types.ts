/** The incident-style order that tells `ceo` the primary checkout is not at `origin/main`. */
export type PrimaryStaleOrder = {
  session: string; cause: string; subject: string; discriminator: string;
  prompt: string; causeKey: string;
};

/** Any order that carries a cause and a prompt, which the stale-primary notice is put at the head of. */
export type OrderWithPrompt = { cause?: string; prompt: string };
