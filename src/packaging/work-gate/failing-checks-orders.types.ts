import type { BaseTip } from "../../work-gate/pr-checks.types.ts";

/** One red-checks order as the tests read it: its cause, prompt, session, subject, discriminator and dedupe key. */
export type RedChecksOrder = { cause: string, prompt: string, session: string, subject: string, discriminator: string, causeKey: string };

/** The options of one red-checks order read: the base tip it was judged against and the pull request it is about. */
export type RedOrderOptions = { baseTip?: BaseTip | null; pr?: object };
