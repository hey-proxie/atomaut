/** An order whose cause key is the one a claim is read from. */
export type CausedOrder = { causeKey: string };
/** One armed delivery: the folder it was made in, the session name, and the row it is for. */
export type ArmedDelivery = { dir: string; name: string; row: number };
