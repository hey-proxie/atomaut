import type { GitSync } from "../index.types.ts";
import type { TicketContext } from "../pr-open-ticket.types.ts";

/** What the local review step is made on: the `gh pr` subcommand, the body, the run's context, the git read, and the base. */
export type LocalReviewStepInputs = { mode: string; body: string; ticket: TicketContext; git: GitSync; base: string };
