/** The code a child runs under a declared host, given the checkout's path. */
export type CheckoutScript = (checkout: string) => string;

/** What a child run under a declared host printed and how it ended. */
export type HostRun = { status: number | null; out: string };
