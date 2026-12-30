import type { App } from "../preflight-checks.types.ts";

/** A question for the minter: the App it is about, its arguments, and the environment laid over the App's own. */
export type MinterQuestion = Readonly<{ app: App; args: readonly string[]; env?: Readonly<Record<string, string>> }>;
