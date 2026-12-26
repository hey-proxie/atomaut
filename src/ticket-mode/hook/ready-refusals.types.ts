import type { ReadyCall } from "../shell-reading/git-commands.types.ts";

/** Whether a `gh pr ready` call is let through: what the refusal of a command is made of. */
export type ReadyAllowance = (call: ReadyCall) => boolean;
