/** A cross-reference on a row's timeline: a pull request that names the row, with its state and body. */
export type CrossReference = { number: number; state: string; body: string };

/** The options of the fleet a delivery test builds: the closing pull request, the Region, and the timeline and files it serves. */
export type FleetOptions = { closingPr?: "OPEN" | "MERGED" | "CLOSED"; region: string; timelineNodes?: object[]; filePaths?: Record<number, string[]> };
