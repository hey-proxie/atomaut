/**
 * The types of `ports.ts`.
 */

/** The two ports an instance is started on: the instance's own and the board's page. */
export type PortPair = { port: number; uiPort: number };

/** Picks a free port, which is never the one it is asked to avoid. */
export type PortPicker = () => Promise<number>;
