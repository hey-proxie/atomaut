import type { decide as decideDefault } from "../decisions/decision-provider.ts";
import type { DecisionDependencies } from "../decisions/decision-provider.types.ts";
import type { DecisionClass, DecisionOrder } from "../decision-run/registry.types.ts";
import type { TicketPort } from "../ticket-port/port.types.ts";

/** The inputs of the tier question: the class and order being served, the ticket port, and the provider's seams. */
export type TierInput = Readonly<{ cls: DecisionClass; order: DecisionOrder; port: TicketPort; decide?: typeof decideDefault; decisionDeps?: DecisionDependencies }>;
