/** One pull request's claim sweeps listen for: `waiting` resolves once `say` is called, and `sweeps` is how many listen. */
export type Heard = { readonly waiting: Promise<void>; readonly say: Say; sweeps: number };

/** What a claim's wait calls to say the claim is waiting, so the look that waits for it ends. */
export type Say = () => void;

/** One look of a sweep: what it does, as a promise of its end. */
export type Look = () => Promise<void>;

/** What a look came to, held as a value so that one left behind is handled from the start. */
export type Ended = Readonly<{ failed: false }> | Readonly<{ failed: true; error: unknown }>;

/** Takes one look of a sweep, at `url`: resolves when the look ends, or as soon as the claim of its reviewer begins to wait. */
export type TakeLook = (url: string, look: Look) => Promise<void>;

/** One sweep of open pull requests, given the `take` that makes its looks. */
export type Sweep = (take: TakeLook) => Promise<void>;
