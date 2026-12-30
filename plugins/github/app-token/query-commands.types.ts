import type { AppIdentity } from "./jwt.types.ts";

/** The question a mode of the minter asks of an App. */
export type AppAsk = (app: AppIdentity) => Promise<unknown>;

/** Runs one answer of the minter. */
export type AnswerRun = () => Promise<unknown>;

/** One question of the minter: the mode it was asked in, the role, the environment that holds the role's App, and the argument it was not given, or null. */
export type MinterQuery = Readonly<{ mode: string, role: string, env: Record<string, string | undefined>, needs: string | null }>;
