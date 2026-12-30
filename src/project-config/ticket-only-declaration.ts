import type { ProjectDeclaration } from "../project/project-config.types.ts";
import { SUPPORTED_SCHEMA } from "./declaration-parsing.ts";
import { ABSENT_ROUTING } from "./routing-reading.ts";

/**
 * The declaration a ticket-only run reads: one blank tracker and one blank repository, and no leak patterns of its own. Modules the row path owns read
 * `tracker[0]` and `code[0]` when they load, so an empty list would stop `pr:open` before it ran. Nothing a ticket worker does reads those blanks:
 * the ticket checks name the ticket's own repository, and a row's reads are skipped (A11-74).
 */
export const TICKET_ONLY_DECLARATION: Readonly<ProjectDeclaration> = Object.freeze({
  schema: SUPPORTED_SCHEMA, tracker: [{ key: "", repo: "", board: { owner: "", number: 0 } }], code: [{ key: "", repo: "" }], leakPatterns: [], dora: [],
  offerMilestones: [], routing: ABSENT_ROUTING, repo: "", boardOwner: "", boardNumber: 0,
});
