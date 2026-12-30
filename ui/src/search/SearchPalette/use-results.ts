import { useMemo, useState } from "react";

import type { ShellValue } from "../../shell/ShellProvider.types.ts";
import { browserStorage } from "../../shell/storage.ts";
import { SEARCH_MIN_CHARS, useWorkspaceSearch } from "../../tickets/list/use-workspace-search.ts";
import { recentOf } from "../search-memory.ts";
import { matchesOf, withRun } from "../search-model.ts";

/**
 * What the palette asks the tracker and shows for the words typed: the matches, or Recently opened while fewer than `SEARCH_MIN_CHARS` are typed.
 * Retry gives the search a client of its own, which asks again for the same words.
 * @param shell the shell's value, with the client that asks the tracker
 * @param text the words typed in the palette
 */
export function useResults(shell: ShellValue, text: string) {
  const [attempt, setAttempt] = useState(0);
  const client = useMemo(() => ({ ...shell.client, attempt }), [shell.client, attempt]);
  const search = useWorkspaceSearch(client, text);
  const [kept] = useState(() => recentOf(browserStorage()));
  const query = text.trim();
  const isAsking = query.length >= SEARCH_MIN_CHARS;
  const isAnswered = isAsking && !search.searching && search.refusal === null;
  const rows = isAsking ? (isAnswered ? matchesOf({ found: search.results, queue: shell.queue.data, known: shell.allTickets, text: query }) : []) : kept.matches.map((match) => withRun(match, shell.queue.data));
  return { search, query, asking: isAsking, rows, recent: !isAsking, recentUnreadable: isAsking ? null : kept.unreadable, nothingFound: isAnswered && rows.length === 0, retry: () => setAttempt((count) => count + 1) };
}
