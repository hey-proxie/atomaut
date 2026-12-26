/** A project of the host file: its id (or the checkout's path when it has none), its checkout, and the `beforeTick` it declares, or `null`. */
export type ProjectCheckout = Readonly<{ id: string; checkout: string; beforeTick: string | null }>;

/** Reads a file as text. */
export type FileReader = (path: string) => string;

/** The parts of the host file the reading uses: its list of projects, as written, which may be anything. */
export type HostFileContents = { projects?: unknown };

/** One entry of the host file's project list, as written: each part may be missing or of any type. */
export type HostProjectEntry = { id?: unknown; checkout?: unknown; settings?: unknown };

/** The parts of a project's declaration the reading uses, as written: `beforeTick` may be missing or of any type. */
export type DeclarationContents = { beforeTick?: unknown };
