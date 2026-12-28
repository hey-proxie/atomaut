import type { GithubAdapterOptions, GithubTicketAdapter } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";
import { rows } from "../plugins/row-mode.ts";

export type { GithubAdapterOptions, GithubTicketAdapter } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The kind of tracker the adapter's items belong to: `ItemRef.tracker`. The code host's `rows.tracker` says the same (`rows.test.ts`). */
export const TRACKER = "github";

/** The query the adapter's open-items read sends, for a test that holds it to GitHub's GraphQL pool. */
export const openItemsQuery = (): string => rows().openItemsQuery;

/**
 * The adapter. `TicketPort` is the four operations ADR 0046 rules; `OpenItemsReader` is the bulk read `port.ts` explains and keeps apart. The GitHub plugin does the work behind the code host's rows, and this file is core's delegate, so a caller's import does not change. The caller's `run` is still used, with its timeout, identity and call census.
 * @param options the adapter's options
 */
export function githubTicketAdapter(options: GithubAdapterOptions): GithubTicketAdapter {
  return rows().ticketAdapter(options);
}
