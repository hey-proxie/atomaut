import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";

/** What the brief's label names are read for: the tracker, the team the request set, the parent the form names, the team `tickets.pick` names, and where a failed read is said. */
export type LabelNamesAsk = Readonly<{ source: Pick<TicketSource, "setup" | "read">; team: string | undefined; parent: string | undefined; pickTeam: string | null; log: (line: string) => void }>;
