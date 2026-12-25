/** The error a stubbed `systemctl` throws, carrying the output it would have printed. */
export type SystemctlFailure = Error & { stdout?: string };

/** Makes the temporary directory that a test runs in. */
export type DirectoryMaker = () => string;

/** The steps a test runs in a temporary directory, given that directory. */
export type DirectoryBody = (directory: string) => void;

/** The locations that a host identity check reads and writes. */
export type IdentityLocations = { shippedDir: string; scriptDir: string; workersDir: string; leadsDir: string; gitConfigPath: string };
