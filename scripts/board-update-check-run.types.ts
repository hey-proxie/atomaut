/** The two ports a throwaway run's services listen on: the instance's, and the board page's. */
export type ServicePorts = { port: number; uiPort: number };

/** The throwaway queue file, as the update check reads it: its entries, each with its phase. */
export type QueueFile = { entries: { phase: string }[] };
