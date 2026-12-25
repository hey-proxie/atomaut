/** One finding of the host's `host:check --json`: the unit, what is wrong with it, its detail, and whether a person must fix it by hand. */
export type DriftFinding = { unit: string; problem: string; detail: string; manualFix?: boolean; };

/** The order `hostDriftOrders` files for one drift set: the session it wakes, the subject, the stable key and the prompt. */
export type HostDriftOrder = {
  session: string; cause: string; subject: string; discriminator: string;
  prompt: string; causeKey: string;
};
