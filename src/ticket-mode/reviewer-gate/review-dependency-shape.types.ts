export type Form = "sync" | "async";

/** Puts a stub back the way it was before the test started. */
export type Restore = () => void;

/** The calls the stub `pnpm` logged, read when asked. */
export type StubLog = () => string[];

/** A test's two checkouts: the clone and the review tree. */
export type CheckoutPair = { clone: string; tree: string };

/** A workspace package's manifest: its name and the other fields it declares. */
export type WorkspaceManifest = { name: string; dependencies?: object };

/** A test body run for each form of the review checkout, in one session. */
export type FormSessionBody = (form: Form, session: string) => Promise<void>;

/** A test body run for each form of the review checkout. */
export type FormBody = (form: Form) => Promise<void>;
