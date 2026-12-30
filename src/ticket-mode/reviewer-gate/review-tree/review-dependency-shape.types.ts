export type Form = "sync" | "async";

/** Puts a stub back the way it was before the test started. */
export type Restore = () => void;

/** The package the stand-in registry does not hold, when a test names one. */
export type Registry = { unpublished?: string };

/** A test's two checkouts: the clone and the review tree. */
export type CheckoutPair = { clone: string; tree: string };

/** A workspace package's manifest: its name and the other fields it declares. */
export type WorkspaceManifest = { name: string; dependencies?: object };

/** A test body run for each form of the review checkout, in one session. */
export type FormSessionBody = (form: Form, session: string) => Promise<void>;

/** A test body run for each form of the review checkout. */
export type FormBody = (form: Form) => Promise<void>;

/** What a manifest declares, as the stand-in `pnpm` reads it to install. */
export type DeclaredPackages = { dependencies?: object; devDependencies?: object };
