/** Runs `systemctl` with the given arguments and returns its standard output. */
export type SystemctlRun = (commandArguments: string[]) => string;
/** A delivery with the session it went to and the moment it was made, epoch ms. */
export type TimedDelivery = { at: number; session: string; };
/** The inputs that pick out the deliveries a restart or an interruption killed. */
export type KilledDeliveriesInput<D extends TimedDelivery> = { deliveries: D[]; at: number; until?: number; moved: (session: string, from: number, to: number) => boolean; windowMs?: number; };
