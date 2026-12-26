/** Settled green, or not, with why. */
export type CheckVerdict = Readonly<{ green: true }> | Readonly<{ green: false; reason: string }>;

/** One check of the view's rollup, by the name it goes by, with its conclusion (a commit status's state). */
export type NamedCheck = Readonly<{ name: string; conclusion: string; status: string }>;

/** What a check that is not a pass is doing, as the reason words it. */
export type Unsettled = "red" | "cancelled" | "running" | "not reported";
