import { useEffect, useState } from "react";
import type { Client } from "../api/client.ts";
import type { TicketView } from "../api/types.ts";

/** How long the search waits after the last key before it asks the tracker, in ms. */
export const SEARCH_WAIT_MS = 300;
/** The fewest characters a search asks the tracker for: one character matches most of a workspace. */
export const SEARCH_MIN_CHARS = 2;

/** What the search found: the matches, whether it is still asking, and the server's sentence when it could not. */
export type WorkspaceSearch = Readonly<{ results: readonly TicketView[]; searching: boolean; refusal: string | null }>;

const NOTHING: WorkspaceSearch = { results: [], searching: false, refusal: null };

type Found = WorkspaceSearch & Readonly<{ term: string }>;

/**
 * The tracker's matches for `text`, asked `SEARCH_WAIT_MS` after it last changed; nothing for `null` (a tracker that cannot search) or a text shorter than `SEARCH_MIN_CHARS`.
 * The search reaches the whole workspace: it finds open tickets whoever holds them and whatever their project, not only the ones the list shows.
 * @param client the API client that asks the tracker
 * @param text what the person typed in the search box, or null when the tracker cannot search
 */
export function useWorkspaceSearch(client: Client, text: string | null): WorkspaceSearch {
  const [found, setFound] = useState<Found>({ ...NOTHING, term: "" });
  const term = text?.trim() ?? "";
  const asking = term.length >= SEARCH_MIN_CHARS;
  useTrackerSearch({ client, term, asking, setFound });
  if (!asking) return NOTHING;
  return found.term === term ? { results: found.results, searching: false, refusal: found.refusal } : { ...NOTHING, searching: true };
}

function useTrackerSearch({ client, term, asking, setFound }: Readonly<{ client: Client; term: string; asking: boolean; setFound: (found: Found) => void }>): void {
  useEffect(() => {
    if (!asking) return undefined;
    const stop = new AbortController();
    const timer = setTimeout(() => askTracker({ client, term, stop, setFound }), SEARCH_WAIT_MS);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [client, term, asking, setFound]);
}

function askTracker({ client, term, stop, setFound }: Readonly<{ client: Client; term: string; stop: AbortController; setFound: (found: Found) => void }>): void {
  void client.search(term, stop.signal).then((answer) => {
    if (!stop.signal.aborted) setFound(answer.ok ? { term, results: answer.data, searching: false, refusal: null } : { term, results: [], searching: false, refusal: answer.refusal });
  });
}
