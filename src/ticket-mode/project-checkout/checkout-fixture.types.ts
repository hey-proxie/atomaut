/** A function that commits a file of the given name to the `main` of origin, and answers that commit's time in ms. */
export type CommitPusher = (name: string) => number;

/** An origin, a clone of it that is the project's `checkout`, and a function that commits a file to origin's `main` and answers that commit's time in ms. */
export type CheckoutFixture = Readonly<{ origin: string; checkout: string; pushCommit: CommitPusher }>;
