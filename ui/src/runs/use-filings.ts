import type { FilingGroupView } from "../api/types.ts";
import { usePoll } from "../api/use-poll.ts";
import { useShell } from "../shell/ShellProvider.tsx";

/** What the page knows of the held filings: the groups the board lists, and the board's sentence when it could not be read. */
export type Filings = Readonly<{ groups: readonly FilingGroupView[]; unreadable: string | null }>;

/** The sentence of a board older than the held filings, which has no such route: it is no failure, so nothing is drawn for it. */
const NO_ROUTE = /^no route /;

/**
 * The filings the board holds back (HEY-160), read from `/api/filings` as the shell polls its other reads. The last groups read stay while the board is unreachable or restarting, as the page's other lists do. A board without
 * the route (an older one) has none, and a read that failed says so in the board's words, so that a failed read is never taken for nothing held.
 */
export function useFilings(): Filings {
  const { client, connection } = useShell();
  const filings = usePoll(client.filings, { connection, isEmpty: (view) => view.groups.length === 0 });
  const isFailed = filings.state === "error" && filings.refusal !== null && !NO_ROUTE.test(filings.refusal);
  return { groups: filings.data?.groups ?? [], unreadable: isFailed ? filings.refusal : null };
}
