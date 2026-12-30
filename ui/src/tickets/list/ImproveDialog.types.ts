import type { ConfigView, TicketView } from "../../api/types.ts";
import type { ScoredReadiness } from "./readiness-model.types.ts";

/** What "Improve with the writer" was pressed on: the ticket and its score. */
export type Improving = Readonly<{ ticket: TicketView; view: ScoredReadiness }>;

/** The props of the New ticket dialog filled in from a low readiness score: what it is filled in from, the instance's config, and what closes it. */
export type ImproveDialogProps = Readonly<{ improving: Improving; config: ConfigView; onClose: () => void }>;
