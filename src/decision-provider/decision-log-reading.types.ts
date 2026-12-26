/** One routing as the log reads: `at` is the REQUEST's when there was one, `asked` says whether the provider was ever asked, and `outcome` is {@link OUTCOME_ASKED} while none has come. */
export type LoggedDecision = { use: string; id?: string; at: number; asked: boolean; outcome: string; reason?: string };

/** A line of the decision log: any record that names its `use` and its time `at` */
export type LogLine = Record<string, unknown> & { use: string; at: number };

/** The decisions read so far, the requests still open by their pairing key, and the line being read */
export type LogLineReading = { decisions: LoggedDecision[]; open: Map<string, LoggedDecision[]>; line: unknown; };

/** A logged line that pairs with its request: the decisions and open requests it changes, and the line's pairing key */
export type PairedLineInput = { decisions: LoggedDecision[]; open: Map<string, LoggedDecision[]>; line: LogLine; id: string | undefined; key: string; };
