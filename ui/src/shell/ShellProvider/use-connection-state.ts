import { useMemo } from "react";

import { createClient } from "../../api/client.ts";
import { useWriterRuns } from "../../new-ticket/use-writer-runs.ts";
import { unreachableOf } from "../shell-model.ts";
import type { ConnectionReadsProps } from "../ShellProvider.types.ts";
import { useReachability } from "../use-reachability.ts";
import { derivedOf } from "./derived-projects.ts";
import { ticketsOf } from "./shown-tickets.ts";
import { useChoices } from "./use-choices.ts";
import { checkNowOf, useConnectionPolls } from "./use-connection-polls.ts";

export function useConnectionState({ connection, fetchWith, reload }: Omit<ConnectionReadsProps, "children">) {
  const client = useMemo(() => createClient(connection, fetchWith === undefined ? {} : { fetch: fetchWith }), [connection, fetchWith]);
  const polls = useConnectionPolls({ client, connection, reload });
  const choices = useChoices({ client, config: polls.config, ticketsRead: polls.ticketsRead });
  const tickets = ticketsOf({ polls, reads: choices.reads, scope: choices.picks.scope, refusalSentence: choices.picks.refusalSentence });
  const derived = derivedOf({ ticketsData: tickets.data, ticketsReadData: polls.ticketsRead.data, extra: choices.reads.extra, configData: polls.config.data, picked: choices.picks.picked, projectNames: choices.reads.projectNames, read: choices.reads.read, rememberedProject: choices.rememberedProject });
  const unreachable = unreachableOf(connection, [polls.queue, polls.ticketsRead, polls.config]);
  const { reconnected } = useReachability(unreachable, tickets.refresh);
  const checkNow = checkNowOf(polls);
  const writers = useWriterRuns({ client, connection, tickets, enabled: polls.config.data?.writer === true });
  return { client, polls, choices, tickets, derived, unreachable, reconnected, checkNow, writers };
}
