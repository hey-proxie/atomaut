/**
 * The listener calls with the global `fetch`, which takes no option of a request, so the limit is the process's.
 */
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";

import { CONNECT_ATTEMPT_MS } from "../../checkout/fresh-fetch.ts";

/** Gives each address of a host the time `freshFetch` gives it to accept a connection, in place of Node's 250 ms. */
export function raiseConnectLimit(): void {
  setDefaultAutoSelectFamilyAttemptTimeout(CONNECT_ATTEMPT_MS);
}
