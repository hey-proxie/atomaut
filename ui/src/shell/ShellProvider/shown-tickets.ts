import { ticketsView } from "../shell-model.ts";
import type { TicketsOfInputs } from "./shown-tickets.types.ts";

export function ticketsOf({ polls, reads, scope, refusalSentence }: TicketsOfInputs) {
  const { ticketsRead, config } = polls;
  return {
    ...ticketsView(ticketsRead, config, { scope, extra: reads.extra, reading: reads.reading, refusal: refusalSentence }),
    refresh: () => {
      ticketsRead.refresh();
      config.refresh();
      reads.readScope(scope);
    },
  };
}
