import type { Client } from "../../api/client.ts";
import type { TicketView } from "../../api/types.ts";

/** What the search found: the matches, whether it is still asking, and the server's sentence when it could not. */
export type WorkspaceSearch = Readonly<{ results: readonly TicketView[]; searching: boolean; refusal: string | null }>;

/** A search answer kept with the text it was asked for, so a stale answer is never shown. */
export type Found = WorkspaceSearch & Readonly<{ term: string }>;

/** Stores the answer that came back for the text asked. */
export type SetFound = (found: Found) => void;

/** What the tracker search needs: the client, the text asked, whether to ask, and the setter of the answer. */
export type TrackerSearchInputs = Readonly<{ client: Client; term: string; asking: boolean; setFound: SetFound }>;

/** What one tracker request needs: the client, the text, the controller that cancels it, and the setter of the answer. */
export type TrackerAskInputs = Readonly<{ client: Client; term: string; stop: AbortController; setFound: SetFound }>;
