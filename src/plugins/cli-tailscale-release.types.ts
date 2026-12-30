/** The outcome of a release step: whether it worked, and what it says when it did not. */
export type ReleaseOutcome = { ok: boolean; detail: string };

/** What a stand-in plugin module reads of the dependencies it is built with. */
export type BuiltWith = { stateDir: string };
