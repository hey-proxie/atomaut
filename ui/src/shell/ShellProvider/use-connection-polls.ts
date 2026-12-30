import { useEffect, useRef } from "react";

import { POLL_MS } from "../../../../src/ticket-mode/board-view/reconnect.ts";
import { isQueueEmpty } from "../../api/emptiness.ts";
import type { ConfigView, QueueView, TicketView } from "../../api/types.ts";
import { usePoll } from "../../api/use-poll.ts";
import { useUpdate } from "../../updating/use-update.ts";
import { isLive } from "../shell-model.ts";
import type { CheckNow, ConnectionPollsInputs, Polls } from "./use-connection-polls.types.ts";

export function useConnectionPolls({ client, connection, reload }: ConnectionPollsInputs) {
  const config = usePoll<ConfigView>(client.config, { connection, repeat: false, isEmpty: () => false });
  const updating = useRef(false);
  const queue = usePoll<QueueView>(client.queue, { connection, isEmpty: isQueueEmpty, maxWaitMs: () => (updating.current ? POLL_MS : Infinity) });
  const update = useUpdate(queue.cached ? { state: queue.state, data: null } : queue, reload);
  useEffect(() => {
    updating.current = update.kind === "updating";
  }, [update.kind]);
  const ticketsRead = usePoll<TicketView[]>(client.tickets, { connection, repeat: false });
  return { config, queue, update, ticketsRead };
}

export function checkNowOf({ queue, config, ticketsRead }: Polls): CheckNow {
  return () => {
    queue.refresh();
    for (const read of [config, ticketsRead]) {
      if (!isLive(read.state)) read.refresh();
    }
  };
}
