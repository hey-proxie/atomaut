/** The failure `defaultGit` rejects with. */
export type GitFailure = Error & { code?: number; stdout?: string; stderr?: string };

/** The `PATH` with the stand-ins first, and the one to put back. */
export type StandInPaths = Readonly<{ standIns: string; path: string | undefined }>;

/** The calls made while the stand-ins are on `PATH`. */
export type Calls = () => Promise<void>;
