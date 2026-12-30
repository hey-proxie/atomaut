import { useEffect, useLayoutEffect, useMemo, useState } from "react";

import type { Answer } from "../../api/answer.types.ts";
import { type Client, createClient } from "../../api/client.ts";
import type { Fetch } from "../../api/request.types.ts";
import { readCached, writeCached } from "../../api/session-cache.ts";
import type { ConnectionsView } from "../../api/types.ts";
import type { Listing } from "../ShellProvider.types.ts";
import type { ListingRead, ListingSetter, RetryRead } from "./use-listing.types.ts";

const NO_CONNECTIONS: Listing = { connections: [], refusal: null };

const listingOf = (view: ConnectionsView): Listing => ({ connections: view.connections, refusal: view.refusal });

/**
 * `/api/connections`, read once (and again on `retry`). It starts from the list the tab kept (A11-270), so a page after the first has its connection at once and its reads need not wait for
 * this one. A first read that fails leaves an empty list, as `ui.html` does: this is the only case under `pnpm ui:dev`. A read that fails after a list is held keeps that list, so the
 * sentence the person is trying to fix is not cleared by the failure.
 * THE KEPT LIST IS TAKEN UP AFTER HYDRATION, before the browser paints: the island's first render must be the page's static HTML, which was built with nothing kept, or React throws that
 * HTML away (error #418). Everything that reads a kept answer of its own sits beneath the list, so it is mounted afresh then, not hydrated.
 * The static HTML that `Shell.astro` holds back for a tab with a kept list is shown once that list is drawn, before the browser paints.
 * @param fetchWith a test's stand-in for the browser's `fetch`, or undefined to use the browser's.
 */
export function useListing(fetchWith: Fetch | undefined): ListingRead {
  const client = useMemo(() => createClient(null, fetchWith === undefined ? {} : { fetch: fetchWith }), [fetchWith]);
  const [listing, setListing] = useState<Listing | null>(null);
  useKeptListing(client, setListing);
  useDropKeptMark(listing);
  const retry = useConnectionsRead(client, setListing);
  return { listing, retry };
}

function useKeptListing(client: Client, setListing: ListingSetter): void {
  useLayoutEffect(() => {
    const kept = readCached<ConnectionsView>(null, client.connections.path);
    if (kept !== null) setListing((before) => before ?? listingOf(kept.data));
  }, [client]);
}

function useDropKeptMark(listing: Listing | null): void {
  useLayoutEffect(() => {
    if (listing !== null) delete document.documentElement.dataset.kept;
  }, [listing]);
}

function useConnectionsRead(client: Client, setListing: ListingSetter): RetryRead {
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const reading = new AbortController();
    void client.connections(reading.signal).then((answer) => {
      if (!reading.signal.aborted) receiveListing(client, answer, setListing);
    });
    return () => reading.abort();
  }, [client, attempt]);
  return () => setAttempt((count) => count + 1);
}

function receiveListing(client: Client, answer: Answer<ConnectionsView>, setListing: ListingSetter): void {
  if (answer.ok) writeCached(null, client.connections.path, answer.data);
  setListing((before) => (answer.ok ? listingOf(answer.data) : (before === null ? NO_CONNECTIONS : before)));
}
