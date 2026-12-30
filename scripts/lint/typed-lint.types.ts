import type { ChildStage } from "../check-changed/check-stages.types.ts";

/** What the `lint:types` stage is made of: the checkout, the files the change touches, the stages it waits for, and the caller's environment. */
export type TypedLintInput = { root: string; changed: readonly string[]; after: readonly string[]; environment?: NodeJS.ProcessEnv };

/** The program the typed lint runs, its arguments, directory and environment. */
export type TypedLintCommand = Pick<ChildStage, "command" | "args" | "cwd" | "env">;
