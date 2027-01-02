/**
 * The types of `connect-limit.e2e.test.ts`.
 */

/** A server that is busy: its port, and what stops it. */
export type BusyServer = { port: number; stop: () => Promise<unknown> };

/** One address a name is looked up as. */
export type Address = { address: string; family: number };

/** What a lookup of every address of a name answers with. */
export type Answer = (error: null, addresses: Address[]) => void;

/** What sets the limit a call is made under. */
export type Arrange = () => void;
