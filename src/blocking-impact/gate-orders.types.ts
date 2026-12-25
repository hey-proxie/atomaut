/** An order the gate gives a session: what it is for, what it is about, and the prompt it is given with. */
export type BlockingOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string };
