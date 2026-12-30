import type { TicketSource } from "../contracts/tracker.types.ts";

/** The fake as a tracker: it has every optional operation but `runFiling`, which a test that needs it adds. */
export type FakeTicketSource = Required<Omit<TicketSource, "runFiling">> & Pick<TicketSource, "runFiling">;
