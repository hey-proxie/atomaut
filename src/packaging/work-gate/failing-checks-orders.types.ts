import type { BaseTip } from "../../work-gate/pr-checks.types.ts";

/** One red-checks order as the tests read it: its cause, prompt, session, subject, discriminator and dedupe key. */
export type RedChecksOrder = { cause: string, prompt: string, session: string, subject: string, discriminator: string, causeKey: string };

/** The options of one red-checks order read: the base tip it was judged against and the pull request it is about. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- `readBaseTip` gives null for a refused read and `decide` takes an unread tip left out; the tests hand `redOrder` each of the two.
export type RedOrderOptions = { baseTip?: BaseTip | null; pr?: object };
