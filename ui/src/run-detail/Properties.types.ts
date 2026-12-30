import type { RunEntry } from "../runs/index.types.ts";
import type { Properties as PropertiesView } from "./run-detail-model/properties.types.ts";
/** The props of the Properties list: the run and the values it draws. */
export type PropertiesProps = Readonly<{ entry: RunEntry; values: PropertiesView }>;

/** The props of the ticket link: the run whose ticket it opens. */
export type TicketLinkProps = Readonly<{ entry: RunEntry }>;
