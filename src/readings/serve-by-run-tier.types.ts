import type { decide as decideDefault, DecisionDeps as DecisionDependencies } from "../decisions/decision-provider.ts";
import type { DecisionClass, DecisionOrder } from "../decision-run/registry.ts";
import type { TicketPort } from "../ticket-port/port.ts";

/** The inputs of the tier question: the class and order being served, the ticket port, and the provider's seams. */
export type TierInput = Readonly<{ cls: DecisionClass; order: DecisionOrder; port: TicketPort; decide?: typeof decideDefault; decisionDeps?: DecisionDependencies }>;
