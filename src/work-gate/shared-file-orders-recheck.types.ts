/** An order the re-check tests read back. */
export type RecheckOrder = { session: string, fallback?: string, cause: string, causeKey: string, prompt: string, subject: string, discriminator: string };
/** The re-check reading a test asks for. */
export type RecheckSwitch = { recheck: boolean };
/** The off and on orders of one dirty fixture. */
export type DirtyOrders = { off: RecheckOrder; on: RecheckOrder };
/** One named check of the dirty fixture. */
export type DirtyCheck = { name: string; check: (orders: DirtyOrders) => void };
