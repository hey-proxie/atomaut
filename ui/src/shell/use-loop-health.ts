import { useEffect, useState } from "react";

import { receivedFigures } from "../../../src/ticket-mode/instance-health/received-figures.ts";
import { sendRequest } from "../api/request.ts";
import type { Fetch } from "../api/request.types.ts";
import type { ViewConnection } from "../api/types.ts";
import type { LoopHealth } from "./loop-line.types.ts";
import type { HealthAnswer, PendingRead, ReadParts, SetLoopHealth, StopLoopPolling } from "./use-loop-health.types.ts";

/** How often the loop line is read again, in ms. */
export const LOOP_POLL_MS = 10_000;

/**
 * The loop readings of the connection shown and of the page's own service, read now and every LOOP_POLL_MS. A read that fails, or a service from
 * before `/api/health` (a 404), gives no reading, so the line is not drawn. A change of connection starts again from no reading.
 * A read still waiting on a slow instance is left to finish, so reads never pile up behind it.
 * @param connection the connection shown, or null when none is
 * @param fetch the function that sends the reads
 */
export function useLoopHealth(connection: ViewConnection | null, fetch: Fetch): LoopHealth {
  const [health, setHealth] = useState<LoopHealth>({});
  useEffect(() => pollLoopHealth(connection, fetch, setHealth), [connection, fetch]);
  return health;
}

function pollLoopHealth(connection: ViewConnection | null, fetch: Fetch, setHealth: SetLoopHealth): StopLoopPolling {
  setHealth({});
  const reading = new AbortController();
  const read = onePendingRead({ connection, fetch, reading, setHealth });
  void read();
  const timer = setInterval(() => void read(), LOOP_POLL_MS);
  return () => {
    reading.abort();
    clearInterval(timer);
  };
}

function onePendingRead({ connection, fetch, reading, setHealth }: ReadParts): PendingRead {
  let isInFlight = false;
  return async () => {
    if (isInFlight) return;
    isInFlight = true;
    const next = await fetchHealth(connection, fetch, reading.signal);
    isInFlight = false;
    if (reading.signal.aborted) return;
    setHealth(next);
  };
}

async function fetchHealth(connection: ViewConnection | null, fetch: Fetch, signal: AbortSignal): Promise<LoopHealth> {
  const call = { method: "GET", path: "/api/health", signal } as const;
  const [instance, page] = await Promise.all([sendRequest<HealthAnswer>({ connection, fetch }, call), sendRequest<HealthAnswer>({ connection, fetch, atRoot: true }, call)]);
  return { ...(instance.ok && shownOf(instance.data)), ...(page.ok && page.data.loop?.page && { page: page.data.loop.page }) };
}

/** What the instance's `answer` gives the line: each part it has, and none for one it has not worked out yet, which it writes as null and an older instance leaves out: the filter leaves both out. PURE. */
function shownOf(answer: HealthAnswer): LoopHealth {
  const { requests, board } = answer.loop ?? {};
  const { figures, watchdog, load } = answer;
  return Object.fromEntries(Object.entries({ requests, board, figures: figures && receivedFigures(figures), watchdog, load }).filter(([, part]) => part)) as LoopHealth;
}
