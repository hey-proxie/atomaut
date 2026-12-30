import type { ProposedEdit } from "../../queue/queue-entries-and-outcomes.ts";

/** The outcome field that carries a proposed edit, when the worker proposed one. */
export type EditField = Readonly<{ edit?: ProposedEdit }>;

/** The title and description an edit proposes, each only when it is given. */
export type ProposedText = { title?: string; description?: string };
